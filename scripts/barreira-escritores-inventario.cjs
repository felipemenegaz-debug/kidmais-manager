/* eslint-disable @typescript-eslint/no-require-imports */
// B-16 (plano rev. 4.1, §2 e §8 item 1): inventário dos INICIADORES de trabalho no código do web — o que pode começar uma
// escrita sem passar por uma requisição nova, ou por uma requisição que a manutenção do Render não barra. Rodada 2
// (P2-02 do Astra): a varredura é SINTÁTICA (AST do TypeScript), não por linha, e cobre:
//   - temporizadores em qualquer forma: `setInterval`/`setTimeout`/`setImmediate`/`queueMicrotask`/`nextTick` citados
//     como identificador (chamada com qualquer espaçamento, alias `const t = setInterval`, desestruturação), como
//     propriedade (`globalThis.setInterval`, `timers.setTimeout`) ou por índice literal (`x['setInterval']`);
//   - `after` (e `unstable_after`) importado de qualquer módulo, inclusive com alias, e `ns.after` de import em namespace;
//   - `new Worker`, módulos sensíveis (child_process, worker_threads, cluster, timers) por import ou `require` literal,
//     e execução dinâmica (`eval`, `Function`, `import()` com argumento não literal);
//   - exportação `register` e arquivos de raiz (`instrumentation`, `middleware`, `proxy`, `next.config`);
//   - EXECUÇÃO NO NÍVEL DO MÓDULO: toda chamada, `new`, template marcado e `await` que roda ao importar o arquivo
//     (inicializadores de declarações, IIFEs, `export default f()`, membros estáticos de classe), exceto quando é
//     comprovadamente pura. Rodada 3 (P2-R2-01): puro exige que TODA referência a nome dentro da chamada (função,
//     argumentos, callbacks, aliases) resolva para a lista pura, um nome da própria função, uma declaração local sem
//     reatribuição cujo valor é puro, ou um nome importado de arquivo LOCAL cuja declaração exportada é pura pela mesma
//     regra; origem desconhecida é impura. Só a chamada impura mais externa é anotada; a chave leva o texto e o sha do
//     texto completo (e o campo `porque`, fora da chave, diz a primeira referência que impediu a pureza).
//     Rodada 4 (P2-R3-01): o nome é resolvido pela declaração antes da lista pura (que vale só para o global); nome
//     declarado mais de uma vez no módulo ou de forma não seguida é impuro; valor com membro alterado (no arquivo, por
//     alias direto, ou em outro arquivo que o web carrega) e global da lista alterado deixam de ser puros; `extends`
//     de classe é valor; namespace com corpo é percorrido. Rodada 5 (P2-R4-01/02): a alteração é registrada na origem do
//     valor (seguindo reexportações e o nome da `export default function`); alias inclui desestruturação por
//     atribuição e valores dentro de array, objeto, condicional e ||/??/&&, com profundidade (trocar um campo de
//     recipiente novo não altera o valor de dentro); `globalThis.Nome` conta mesmo com `Nome` local, inclusive por
//     alias do global; chave dinâmica do global torna impuro todo global; `undefined` é resolvido como qualquer nome;
//     Rodada 6 (P2-R5-01..04): profundidade no teto é desconhecida e propaga; default de padrão e de parâmetro é
//     valor do alias; o próprio global (envoltórios, padrão, recipiente, Object.assign) é raiz e torna impuro todo
//     global; origem em namespace (`export * as ns`, `import * as N` reexportado) invalida tudo o que ele carrega;
//     Rodada 7 (P2-R6-01/02 e varredura própria): default abreviado `({ y = x } = …)` e valor abreviado `{ globalThis }`
//     resolvidos como os explícitos; alias também por escrita em membro (`o.a = x`, `||=`), `for…of`, campo estático,
//     métodos que guardam (`push`, `Object.assign`, `Reflect.set`, `defineProperty`), espalhamento de literal e acesso
//     sobre o que não é nome (`[x][0]`, `(c ? x : y).f = …`); alteração em outro arquivo entra como semente com
//     profundidade no arquivo de origem (ponto fixo) e torna impura a declaração também no próprio arquivo. O alias é
//     por profundidade, sem chave: escrita funda em `e` alcança o que foi guardado em `e.a.b` (conservador).
//     Rodada 8 (P2-R7-01/02/03, P3-R7-01 e varredura própria): construtores e fábricas de recipiente guardam os
//     argumentos (Map/Set/WeakMap/WeakSet, Array, Array.of/from, Object.values/entries/assign/freeze; outro `new` e
//     Object.fromEntries/create em nível desconhecido); `m.set(k, v)` guarda a chave; a chamada é reconhecida com
//     envoltório, vírgula, índice literal ou dinâmico, `globalThis.Object` e alias de Object/Reflect; valor de pacote
//     alterado em qualquer arquivo (direto, por alias, namespace ou reexportação) tira o import da lista pura.
//     Rodada 9 (P2-R8-01/02/03 e varredura própria): o valor do callee e de cada nome é resolvido como CONJUNTO de
//     candidatos (global, método de global ou desconhecido) a partir de todas as fontes (declaração, atribuição,
//     desestruturação, condicional, lógico, vírgula, envoltório, global qualificado); cada candidato aplica seu modelo,
//     e chamada sem modelo de global, de callee dinâmico ou com nome de fábrica sobre valor desconhecido devolve os
//     argumentos em nível desconhecido; métodos de recipiente (at/get/slice/entries/values/next…) têm modelo; Map guarda
//     no nível do par; argumento espalhado em mutador ou método que guarda é conservador; namespace alterado registra
//     os valores de PACOTE que o arquivo importa ou reexporta (também por require e import = require);
//   - GUARDA DE CLIENTE: módulo `'use client'` cujo fechamento de imports locais (sem os apagados por serem só de tipo)
//     carrega um driver de banco vira ocorrência `cliente-alcanca-banco` (base da classe NAVEGADOR). Rodada 4
//     (P2-R3-02): `'use client'` em qualquer posição do prólogo de diretivas e import usado só em `extends` contam.
//     Rodada 5 (P2-R4-03): em JavaScript todo import de valor conta, usado ou não (o compilador não o apaga);
//   - rotas com `x-kidmais-worker-secret` (processadores chamados por worker) e rotas de webhook;
//   - GATE DE INICIALIZAÇÃO: os arquivos que os comandos do `render.yaml` executam (build, start, pre-deploy), seguidos
//     por `npm run`/`npm start` até os scripts do `package.json` e pelas dependências locais (`require`/`import` relativos),
//     entram com o sha do conteúdo: qualquer mudança neles muda a chave e exige reclassificação revisada;
//   - `package.json` (scripts e ganchos pre/post) e `render.yaml` (comandos e tipos de serviço).
// Cada ocorrência tem uma chave estável (padrão|arquivo|texto, #n para repetições) e é comparada com
// `scripts/barreira-escritores-inventario.json`, que classifica cada uma com o motivo. Ocorrência sem classificação =
// NOVA: o teste do CI falha. Classificada e não encontrada = AUSENTE (informação: pode existir só na outra árvore).
// Lacunas declaradas: efeitos por coerção/getter/Proxy, chamada a função importada de dependência (node_modules) dentro
// de corpos de função, ganchos de instalação das dependências (`npm ci`), nomes montados em tempo de execução, método
// chamado sobre parâmetro (presumido puro), escopo de bloco tratado como a função inteira, import em namespace ou
// `export default` de expressão (seguidos só como impuros) e alteração de membro por parâmetro, por valor devolvido
// de função, por getter/setter, ou por alias montado de outra forma que não declaração/atribuição (inclusive
// desestruturada) com o valor em array, objeto, condicional ou ||/??/&&; e import-equals/decoradores de membro (fora
// do compilador atual).
//   node scripts/barreira-escritores-inventario.cjs                 → árvore de trabalho (arquivos versionados)
//   node scripts/barreira-escritores-inventario.cjs --ref <commit>  → a árvore do commit (git show), sem checkout
// Códigos: 0 sem novas; 1 com novas ou recusa. Só lê arquivos; não conecta a nada.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');

const RAIZ = path.resolve(__dirname, '..');
const CLASSIFICACAO = path.join(__dirname, 'barreira-escritores-inventario.json');
// Rodada 3: components/ e kidmais-crm-data-access/ também são importados pelo servidor publicado.
const PASTAS = ['app/', 'lib/', 'components/', 'kidmais-crm-data-access/'];
const RAIZ_ARQUIVOS = /^(instrumentation|middleware|proxy|next\.config)\.(ts|tsx|js|mjs|cjs)$/;
const EXTENSOES = /\.(ts|tsx|js|mjs|cjs)$/;
// Testes, harness de teste e prévias não rodam no servidor publicado.
const FORA = /(\.test\.|\.postgres\.test\.|\/__tests__\/|\/harness[-.]|^app\/preview-ux\/)/;
const TEMPORIZADORES = new Set(['setInterval', 'setTimeout', 'setImmediate', 'queueMicrotask', 'nextTick']);
const APOS = new Set(['after', 'unstable_after']);
const MODULOS_SENSIVEIS = /^(node:)?(child_process|worker_threads|cluster|timers(\/promises)?)$/;
// Rodada 4: a lista pura vale só para o GLOBAL de mesmo nome (um import ou declaração com o nome ganha); imports de
// pacote puros são listados pelo par pacote#nome exportado.
const IMPORTS_PUROS = new Set(['zod#z']);
/** Rodada 8: chave de alteração de um valor de pacote (não colide com `arquivo#nome`, que é caminho da árvore). */
const chavePacote = (esp, nome) => `pacote:${esp}#${nome}`;
const PUROS = new Set(['String', 'Object', 'RegExp', 'Set', 'Map', 'Symbol', 'Array', 'Number', 'Math', 'JSON', 'structuredClone', 'Intl',
  'Boolean', 'BigInt', 'URL', 'Date', 'TextEncoder', 'TextDecoder', 'Error', 'TypeError', 'RangeError', 'WeakMap', 'WeakSet', 'encodeURIComponent',
  'decodeURIComponent', 'parseInt', 'parseFloat', 'Uint8Array', 'Uint32Array', 'Int32Array', 'Float64Array', 'undefined']);
const GANCHO_NPM = /^(pre|post)/;

const normalizar = (s) => s.trim().replace(/\s+/g, ' ');
const sha12 = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);

function lerArvore(ref) {
  if (ref) {
    if (!/^[0-9a-f]{7,40}$/.test(ref)) throw new Error('REF_RECUSADA');
    const nomes = execFileSync('git', ['ls-tree', '-r', '--name-only', ref], { cwd: RAIZ, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
    // Rodada 6: os arquivos de código e configuração vêm num único `git cat-file --batch` (antes, um `git show` por
    // arquivo: ~47 s e sem saída nesse intervalo); o resto, sob demanda.
    let lote = null;
    const carregarLote = () => {
      lote = new Map();
      const alvos = nomes.filter((f) => /\.(ts|tsx|js|mjs|cjs|json|ya?ml)$/.test(f) && !f.includes('\n'));
      const buf = execFileSync('git', ['cat-file', '--batch'], { cwd: RAIZ, input: alvos.map((f) => `${ref}:${f}`).join('\n') + '\n', maxBuffer: 1 << 30 });
      let pos = 0;
      for (const f of alvos) {
        const fim = buf.indexOf(10, pos);
        const cabecalho = buf.subarray(pos, fim).toString('utf8');
        pos = fim + 1;
        const m = / blob (\d+)$/.exec(cabecalho);
        if (!m) continue;
        const tamanho = Number(m[1]);
        lote.set(f, buf.subarray(pos, pos + tamanho).toString('utf8'));
        pos += tamanho + 1;
      }
    };
    return {
      nomes,
      ler: (f) => {
        if (!lote) carregarLote();
        return lote.has(f) ? lote.get(f) : execFileSync('git', ['show', `${ref}:${f}`], { cwd: RAIZ, encoding: 'utf8', maxBuffer: 1 << 26 });
      },
    };
  }
  const nomes = execFileSync('git', ['ls-files'], { cwd: RAIZ, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
  return { nomes, ler: (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8') };
}

function relevante(f) {
  if (RAIZ_ARQUIVOS.test(f)) return true;
  return PASTAS.some((p) => f.startsWith(p)) && EXTENSOES.test(f) && !FORA.test(f);
}

function arvoreSintatica(arquivo, texto) {
  const tipo = /\.tsx$/.test(arquivo) ? ts.ScriptKind.TSX : /\.(js|mjs|cjs)$/.test(arquivo) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  return ts.createSourceFile(arquivo, texto, ts.ScriptTarget.Latest, true, tipo);
}

const LITERAL = '#literal';
/** Raiz de uma cadeia `a.b(...).c[...]`: o identificador, LITERAL (array, texto, regex, objeto, número) ou o nó da função
 *  numa IIFE; '?' para o resto. */
function raizDe(e) {
  while (e && (ts.isPropertyAccessExpression(e) || ts.isCallExpression(e) || ts.isElementAccessExpression(e) || ts.isNonNullExpression(e)
    || ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression?.(e) || ts.isTypeAssertionExpression(e))) e = e.expression;
  if (!e) return '?';
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isArrayLiteralExpression(e) || ts.isStringLiteralLike(e) || ts.isTemplateExpression(e) || ts.isRegularExpressionLiteral(e)
    || ts.isObjectLiteralExpression(e) || ts.isNumericLiteral(e)) return LITERAL;
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return e;
  return '?';
}
/** Nomes declarados no escopo de uma função: parâmetros, variáveis e nomes de funções e classes. Não entra em funções
 *  aninhadas (cada uma acrescenta os seus quando é percorrida). Lacuna declarada: o escopo de bloco é a função inteira. */
function nomesDeclarados(fn) {
  const nomes = new Set();
  const ligar = (b) => {
    if (!b) return;
    if (ts.isIdentifier(b)) nomes.add(b.text);
    else if (ts.isObjectBindingPattern(b) || ts.isArrayBindingPattern(b)) for (const el of b.elements) if (!ts.isOmittedExpression(el)) ligar(el.name);
  };
  const visitar = (n) => {
    if (ts.isParameter(n) || ts.isVariableDeclaration(n) || ts.isBindingElement(n)) ligar(n.name);
    if ((ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) && n.name) nomes.add(n.name.text);
    if (n !== fn && ts.isFunctionLike(n)) return;
    ts.forEachChild(n, visitar);
  };
  ts.forEachChild(fn, visitar);
  if ((ts.isFunctionExpression(fn) || ts.isClassExpression(fn)) && fn.name) nomes.add(fn.name.text);
  return nomes;
}
const executavel = (n) => ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isTaggedTemplateExpression(n) || ts.isAwaitExpression(n);

/** Percorre as chamadas que rodam ao avaliar `n`, sem entrar em corpos de função (nem de classe, exceto os estáticos).
 *  Se `achou` devolve `false`, não desce dentro daquela chamada (ela já foi anotada com o texto inteiro). */
function chamadasImediatas(n, achou) {
  if (ts.isFunctionLike(n)) return;
  if (ts.isClassLike(n)) {
    for (const m of n.members) {
      const estatico = ts.canHaveModifiers(m) && ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword);
      if (ts.isClassStaticBlockDeclaration(m)) ts.forEachChild(m.body, (c) => chamadasImediatas(c, achou));
      else if (estatico && ts.isPropertyDeclaration(m) && m.initializer) chamadasImediatas(m.initializer, achou);
      if (m.name && ts.isComputedPropertyName(m.name)) chamadasImediatas(m.name.expression, achou);
    }
    if (n.heritageClauses) for (const h of n.heritageClauses) for (const t of h.types) chamadasImediatas(t.expression, achou);
    for (const d of ts.canHaveDecorators(n) ? ts.getDecorators(n) ?? [] : []) chamadasImediatas(d.expression, achou);
    return;
  }
  if (executavel(n) && achou(n) === false) return;
  ts.forEachChild(n, (c) => chamadasImediatas(c, achou));
}

/** Identificador usado como VALOR (referência), não como nome de propriedade, de declaração, de rótulo ou de tipo. */
function ehReferencia(n) {
  const p = n.parent;
  // Rodada 5 (P2-R4-02): `undefined` é referência como qualquer nome; só é o global depois de excluídos declaração e
  // import que o sombreiem (`import { gravar as undefined }`), pela lista pura.
  if (!p) return true;
  if (ts.isPropertyAccessExpression(p) && p.name === n) return false;
  if (ts.isQualifiedName(p)) return false;
  if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodSignature(p)
    || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p) || ts.isEnumMember(p) || ts.isVariableDeclaration(p) || ts.isParameter(p)
    || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p) || ts.isInterfaceDeclaration(p)
    || ts.isTypeAliasDeclaration(p) || ts.isEnumDeclaration(p) || ts.isModuleDeclaration(p) || ts.isTypeParameterDeclaration(p) || ts.isJsxAttribute(p)) && p.name === n) return false;
  if (ts.isBindingElement(p) && (p.name === n || p.propertyName === n)) return false;
  if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p) || ts.isExportSpecifier(p) || ts.isNamespaceExport(p) || ts.isImportEqualsDeclaration(p)) return false;
  if (ts.isLabeledStatement(p) || ts.isBreakStatement(p) || ts.isContinueStatement(p) || ts.isMetaProperty(p)) return false;
  if ((ts.isJsxOpeningElement(p) || ts.isJsxSelfClosingElement(p) || ts.isJsxClosingElement(p)) && p.tagName === n && /^[a-z]/.test(n.text)) return false;
  return true;
}

/** `extends X<T>` de classe e a expressão de instanciação `f<T>` são VALOR em tempo de execução, embora o TypeScript
 *  classifique o nó como tipo (rodada 4, P2-R3-01/02). Devolve a expressão de valor, ou null. */
function expressaoDeValor(n) {
  if (!ts.isExpressionWithTypeArguments(n)) return null;
  const p = n.parent;
  if (p && ts.isHeritageClause(p) && (p.token === ts.SyntaxKind.ImplementsKeyword || ts.isInterfaceDeclaration(p.parent))) return null;
  return n.expression;
}

const RAIZES_GLOBAIS = new Set(['globalThis', 'window', 'global', 'self']);
const GLOBAL_INTEIRO = '#global';
const PROTOTIPO_SEM_NOME = '#prototipo';
/** Rodada 14 (P2-R13-02): chaves que podem ler um protótipo ('*' = dinâmica) e nativas que leem uma chave dada. */
const CHAVES_DE_PROTOTIPO = new Set(['prototype', '__proto__', '*']);
const LEITORES_DE_CHAVE = new Set(['Reflect.get', 'Object.getOwnPropertyDescriptor', 'Reflect.getOwnPropertyDescriptor']);
/** Rodada 15 (P2-R14-01): método dinâmico ('G.*') dos namespaces que têm leitores de protótipo. */
const LEITORES_DINAMICOS = new Set(['Reflect.*', 'Object.*']);
/** Tira envoltórios que não mudam o valor: parênteses, `as`, `!`, `satisfies`, `<T>`. */
function semEnvoltorio(e) {
  while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression?.(e) || ts.isTypeAssertionExpression(e))) e = e.expression;
  return e;
}
const MUTADORES = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf', 'set', 'deleteProperty']);
/** Rodada 9: mutadores cujo nome é próprio de Object/Reflect (sem `set`, comum em Map): sobre base desconhecida contam. */
const MUTADORES_PROPRIOS = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf', 'deleteProperty']);
/** Alvo de uma escrita (`x`, `x.a`, `x['a'].b`, `(x as T).a`): { nome, global }. Com raiz global (`globalThis.Map.y`, ou alias do
 *  global), o nome é o da primeira propriedade e global = true; chave dinâmica do global vira '*'. null quando a raiz não
 *  é um nome (resultado de chamada, `this`). */
function alvoDe(e, raizes = RAIZES_GLOBAIS) {
  let primeira = null;
  let acessos = 0;
  while (e) {
    if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isSatisfiesExpression?.(e)) e = e.expression;
    else if (ts.isPropertyAccessExpression(e)) { primeira = e.name.text; e = e.expression; acessos++; }
    else if (ts.isElementAccessExpression(e)) { primeira = ts.isStringLiteralLike(e.argumentExpression) || ts.isNumericLiteral(e.argumentExpression) ? e.argumentExpression.text : '*'; e = e.expression; acessos++; }
    else break;
  }
  if (!e || !ts.isIdentifier(e)) return null;
  // Rodada 6 (P2-R5-03): o próprio global, sem propriedade (`Object.assign(globalThis, …)`, `{ root: globalThis }`), é a
  // raiz GLOBAL_INTEIRO; alteração que chega nela torna impuro todo global da lista.
  if (raizes.has(e.text)) return primeira ? { nome: primeira, global: true, prof: acessos - 1 } : { nome: GLOBAL_INTEIRO, global: false, prof: acessos };
  return { nome: e.text, global: false, prof: acessos };
}

/** Nomes que um padrão de atribuição (`[y, { a: z }] = …`) recebe. Alvo que é acesso (`o.a`, `y[0]`) só entra com `acesso`
 *  (função que devolve as raízes alteradas daquele acesso, com `prof` = acessos dentro da raiz); sem ela fica de fora. */
function alvosDoPadrao(e, prof = 0, out = [], acesso = null) {
  if (!e) return out;
  const seguir = (x, p) => alvosDoPadrao(x, p, out, acesso);
  if (ts.isIdentifier(e)) out.push({ nome: e.text, prof });
  else if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e) || ts.isSatisfiesExpression?.(e)) seguir(e.expression, prof);
  else if (ts.isPropertyAssignment(e)) seguir(e.initializer, prof);
  else if (ts.isShorthandPropertyAssignment(e)) out.push({ nome: e.name.text, prof });
  // O resto (`...r`) é cópia rasa: os valores dentro dele estão no mesmo nível dos irmãos.
  else if (ts.isSpreadElement(e) || ts.isSpreadAssignment(e)) seguir(e.expression, prof - 1);
  else if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken) seguir(e.left, prof);
  else if (ts.isObjectLiteralExpression(e)) for (const p of e.properties) seguir(p, prof + 1);
  else if (ts.isArrayLiteralExpression(e)) for (const p of e.elements) seguir(p, prof + 1);
  else if (ts.isBindingElement(e)) seguir(e.name, e.dotDotDotToken ? prof - 1 : prof);
  else if (ts.isObjectBindingPattern(e) || ts.isArrayBindingPattern(e)) { for (const el of e.elements) if (!ts.isOmittedExpression(el)) seguir(el, prof + 1); }
  // Rodada 7: `o.a = x`, `[y[0]] = [x]`: o valor fica `a.prof` acessos dentro da raiz alterada.
  // Rodada 13 (P2-R12-03): o destino explicitamente global (`globalThis.b16slot`) segue global mesmo com local homônimo.
  // Rodada 14 (P2-R13-01): `membro` — a escrita entra num membro da raiz (não a reatribui); o que vem da origem fica DENTRO
  // dela em qualquer deslocamento (`[p.a] = y` guarda o elemento de y em p).
  else if (acesso && (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e))) for (const a of acesso(e)) out.push({ nome: a.nome, global: a.global, prof: prof - a.prof, membro: true });
  return out;
}
const nomesDoPadrao = (e) => alvosDoPadrao(e).map((a) => a.nome);
/** Profundidade desconhecida (teto): a alteração pode estar em qualquer nível. */
const PROF_DESCONHECIDA = 64;
const OPERADORES_LOGICOS = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken]);
const ATRIBUICOES_LOGICAS = new Set([ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken]);
/** Métodos que guardam valores no próprio objeto: índice dos argumentos que entram (início, fim). */
// Rodada 8 (P2-R7-02): `m.set(k, v)` guarda a chave também (Map/WeakMap retêm a chave por identidade).
const METODOS_DO_GERADOR = new Set(['next', 'throw', 'return']);
const METODOS_QUE_GUARDAM = new Map([['push', [0]], ['unshift', [0]], ['splice', [2]], ['fill', [0, 1]], ['set', [0, 2]], ['add', [0, 1]]]);
/** Rodada 8: nível DESCONHECIDO — o valor está guardado em algum ponto (construtor ou fábrica sem modelo, chamada por
 *  nome de método dinâmico); qualquer alteração que chegue ao recipiente alcança a raiz, no teto. */
const NIVEL_DESCONHECIDO = -PROF_DESCONHECIDA;
const nivelDesconhecido = (r) => r.nivel <= NIVEL_DESCONHECIDO;
/** Rodada 8 (P2-R7-01): construtores e fábricas de recipiente com modelo de nível (deslocamento do argumento). Os de
 *  iterável (Map/Set/WeakMap/WeakSet, Array.from, Object.values) mantêm os níveis do argumento; Object.entries desce um. */
const CONSTRUTORES_DE_ITERAVEL = new Set(['Map', 'Set', 'WeakMap', 'WeakSet']);
const FABRICAS_DE_OBJECT = new Map([['values', 0], ['entries', 1]]);
/** Rodada 9: métodos de recipiente (Array, Map, Set, iteradores) com modelo do que devolvem: ELEMENTO (o que está guardado,
 *  um nível abaixo), MESMO (o próprio recipiente), COPIA (recipiente novo com os mesmos elementos e os argumentos; também
 *  `entries`: os pares [chave, valor] do Map já são o nível da iteração, e o par [índice, elemento] do Array fica, de forma
 *  conservadora, no mesmo nível) e PROXIMO ({ value: elemento }). `map`/`flatMap`/`reduce` devolvem o que o callback devolve:
 *  lacuna declarada (retorno de função/parâmetro). */
const METODOS_DE_RECIPIENTE = new Map([
  ...['at', 'find', 'findLast', 'get', 'pop', 'shift'].map((m) => [m, 'ELEMENTO']),
  // Rodada 10 (P2-R9-02): `add`/`set` (Set, Map, WeakSet, WeakMap) devolvem o próprio recipiente; com `fill`, o valor
  // devolvido carrega também o que acabou de ser guardado (mesmo sem nome: `new Set().add(x)`). `keys` (Map/Set) devolve o
  // que está guardado, como `values`.
  ...['fill', 'copyWithin', 'reverse', 'sort', 'add', 'set'].map((m) => [m, 'MESMO']),
  ...['concat', 'filter', 'slice', 'splice', 'toReversed', 'toSorted', 'toSpliced', 'with', 'values', 'keys', 'entries'].map((m) => [m, 'COPIA']),
  ['next', 'PROXIMO'],
]);
/** Rodada 9: nomes de fábrica/leitura de Object/Array/Reflect; sobre valor desconhecido também fazem o recuo. */
const NOMES_DE_FABRICA = new Set(['of', 'from', 'values', 'entries', 'groupBy', 'assign', 'freeze', 'seal', 'preventExtensions', 'get',
  'getPrototypeOf', 'getOwnPropertyDescriptor', 'getOwnPropertyDescriptors', 'fromEntries', 'create']);
/** Rodada 9: globais que devolvem cópia ou primitivo (não guardam o argumento): sem recuo. 'G.*' = todos os métodos de G. */
const NAO_GUARDAM = new Set(['structuredClone', 'String', 'Number', 'Boolean', 'BigInt', 'Symbol', 'parseInt', 'parseFloat', 'isNaN',
  'isFinite', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'btoa', 'atob', 'Date', 'RegExp', 'URL',
  'URLSearchParams', 'Math.*', 'JSON.*', 'Number.*', 'String.*', 'Date.*', 'Symbol.*', 'BigInt.*', 'Array.isArray', 'Object.keys',
  'Object.is', 'Object.hasOwn', 'Object.isFrozen', 'Object.isSealed', 'Object.isExtensible', 'Object.getOwnPropertyNames',
  'Object.getOwnPropertySymbols', 'Reflect.has', 'Reflect.ownKeys', 'Reflect.isExtensible']);
/** Devolvem o próprio primeiro argumento. */
const IDENTIDADE_DE_OBJECT = new Set(['freeze', 'seal', 'preventExtensions']);
const estatico = (m) => ts.canHaveModifiers(m) && Boolean(ts.getModifiers(m)?.some((k) => k.kind === ts.SyntaxKind.StaticKeyword));

/**
 * Nomes cujo valor pode não ser o da declaração (rodadas 4 a 7, P2-R3-01, P2-R4-01, P2-R5-*, P2-R6-*): recebem atribuição, ou
 * têm um membro alterado (`x.a = …`, `x['a'] = …`, `delete x.a`, `x.a++`, `Object.assign(x, …)`, `Object.defineProperty`,
 * `Reflect.set`, `y.push(…)`…), em qualquer ponto do arquivo. A alteração por alias marca a origem: alias é todo lugar que
 * recebe, por declaração, atribuição (também desestruturada, com default, a um membro `o.a = x` ou lógica `||=`), `for…of`,
 * campo estático de classe ou método que guarda (`push`, `Object.assign`…), um valor cuja raiz é a origem — também dentro
 * de array, objeto, condicional, `||`/`??`/`&&`, espalhamento e acesso sobre essas formas (`[x][0]`). Escrita em
 * `globalThis.Nome` (ou em alias do global) marca `Nome` e entra em `.globais` do resultado, mesmo que o arquivo declare um
 * `Nome` próprio; chave dinâmica do global, ou alteração do global inteiro, entra como '*'. `sementes` (nome → profundidade)
 * são alterações feitas em OUTROS arquivos sobre valores deste; `.profundidades` devolve a profundidade de cada membro
 * alterado. Lacuna declarada: alteração por parâmetro, por valor devolvido de função, por getter/setter ou por alias
 * montado de outra forma.
 */
function nomesReatribuidos(sf, sementes = null) {
  // `nomes`: o próprio nome recebe outro valor; `membros`: um membro do valor muda (só este se propaga pelo alias).
  // `membros` guarda a profundidade da alteração (1 = `x.a = …`, 2 = `x.a.b = …`): num alias que é recipiente
  // (`y = [x]`, `y = { a: x }`), só a alteração que desce até o valor de dentro (`y[0].f = …`) alcança a origem.
  const nomes = new Set(), membros = new Map(), globais = new Set();
  const declarados = declaracoesDoModulo(sf);
  // Rodada 6 (P2-R5-01): profundidade no teto = DESCONHECIDA; propaga por qualquer alias, com qualquer deslocamento.
  const TETO = PROF_DESCONHECIDA;
  const somarMembro = (nome, prof) => {
    const p = Math.min(TETO, Math.max(1, prof));
    if ((membros.get(nome) ?? 0) >= p) return false;
    membros.set(nome, p);
    return true;
  };
  // Rodada 5: alias do próprio global (`const g = globalThis`, também em cadeia) é raiz global.
  const raizes = new Set(RAIZES_GLOBAIS);
  const paresGlobais = [];
  const coletarGlobais = (n) => {
    // Rodada 6: com envoltório (`(globalThis)`, `globalThis as X`); as outras formas (padrão, recipiente, condicional)
    // chegam a GLOBAL_INTEIRO pelo alias comum.
    const v = ts.isVariableDeclaration(n) ? semEnvoltorio(n.initializer) : null;
    if (v && ts.isIdentifier(n.name) && ts.isIdentifier(v)) paresGlobais.push([n.name.text, v.text]);
    const r = ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken ? semEnvoltorio(n.right) : null;
    const l = r ? semEnvoltorio(n.left) : null;
    if (r && ts.isIdentifier(l) && ts.isIdentifier(r)) paresGlobais.push([l.text, r.text]);
    ts.forEachChild(n, coletarGlobais);
  };
  coletarGlobais(sf);
  for (let mudou = true; mudou;) {
    mudou = false;
    for (const [a, de] of paresGlobais) if (raizes.has(de) && !raizes.has(a)) { raizes.add(a); mudou = true; }
  }
  // Rodada 9 (P2-R8-01/02): o VALOR de cada nome é resolvido como conjunto de candidatos — global ('Object', 'Array',
  // 'Map'…), método de global ('Object.assign', 'Array.of', 'Object.*' para chave dinâmica) ou DESCONHECIDO ('?') — a
  // partir de TODAS as fontes do nome: declaração, atribuição (também lógica), desestruturação por chave (`const { assign }
  // = Object`), default, condicional, `||`/`??`/`&&`, vírgula, envoltório e global qualificado (`globalThis.Object`, alias do
  // global). Nenhuma possibilidade é descartada: o despacho aplica o modelo de CADA candidato, e '?' aplica o recuo
  // conservador. (Até a r8 havia só pares nome→nome e um dono por alias: P2-R8-02.)
  const ehAcesso = (e) => ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e);
  const normalizar = (e) => {
    e = semEnvoltorio(e);
    while (e && ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.CommaToken) e = semEnvoltorio(e.right);
    return e;
  };
  const DESCONHECIDO = '?';
  // Rodada 10 (P2-R9-01): PRÓPRIO ('§') = valor comprovadamente da lacuna declarada (função/classe/enum declarada, função
  // ou classe literal, import, parâmetro): chamá-lo não faz o recuo. DESCONHECIDO ('?') = origem não resolvida (resultado
  // de chamada, elemento de iterável sem modelo…): pode ser uma função nativa, então chamá-lo faz o recuo E o mutador
  // conservador. Recipiente literal ('[#n]') = array/objeto literal; acessá-lo devolve os candidatos dos elementos.
  const PROPRIO = '§';
  // Rodada 11 (P2-R10-01): EXTERNO ('§e') = valor da lacuna declarada que vem de fora do arquivo ou da função: import,
  // parâmetro, retorno de função própria. Difere do PRÓPRIO só no mutador oculto: membro dele não recebe os ESCAPADOS (é o
  // que separa `z.object(a, b)` e `normal(t).replace(a, b)` de um objeto local). MARCADO ('¤') = objeto em que um
  // DESCONHECIDO foi guardado: acompanha o valor por alias e por membro, e qualquer membro dele pode ser a nativa.
  const EXTERNO = '§e', MARCADO = '¤';
  const semDono = (g) => g === DESCONHECIDO || g === PROPRIO || g === EXTERNO;
  /** Valor que não é candidato de função nem de objeto (global, nome de método de global…)? */
  const semFuncao = (b) => b === DESCONHECIDO || b === PROPRIO || b === EXTERNO || b === MARCADO || b.startsWith('[#');
  const recipientes = [], idDoRecipiente = new Map();
  const recipiente = (e) => {
    if (!idDoRecipiente.has(e)) { idDoRecipiente.set(e, `[#${recipientes.length}]`); recipientes.push(e); }
    return idDoRecipiente.get(e);
  };
  const ehRecipiente = (c) => c.startsWith('[#');
  const chaveDe = (k) => (k && (ts.isIdentifier(k) || ts.isStringLiteralLike(k) || ts.isNumericLiteral(k)) ? k.text : '*');
  // Índice de acesso: só literal (string, gabarito sem substituição, número) é chave conhecida; nome é dinâmico.
  const indiceDe = (k) => (k && (ts.isStringLiteralLike(k) || ts.isNumericLiteral(k)) ? k.text : '*');
  const fontes = new Map();
  /** Fonte: { valor } (expressão), { de, metodo } (membro `metodo` de outra fonte) ou null (desconhecida). */
  const fonte = (nome, f) => { if (!fontes.has(nome)) fontes.set(nome, []); fontes.get(nome).push(f); };
  const PROPRIA = { proprio: true };
  const EXTERNA = { externo: true };
  const fontesDoPadrao = (p, f) => {
    if (!p) return;
    if (ts.isIdentifier(p)) { fonte(p.text, f); return; }
    if (!ts.isObjectBindingPattern(p) && !ts.isArrayBindingPattern(p)) return;
    p.elements.forEach((el, i) => {
      if (ts.isOmittedExpression(el)) return;
      // Rodada 10 (P2-R9-01): o elemento de padrão de array (`const [A] = [Array]`) é o membro de índice i da fonte.
      const membro = ts.isObjectBindingPattern(p) ? chaveDe(el.propertyName ?? el.name) : String(i);
      fontesDoPadrao(el.name, f && !el.dotDotDotToken ? { de: f, metodo: membro } : null);
      if (el.initializer) fontesDoPadrao(el.name, { valor: el.initializer });
    });
  };
  const fontesDaAtribuicao = (p, f) => {
    p = semEnvoltorio(p);
    if (!p) return;
    if (ts.isIdentifier(p)) fonte(p.text, f);
    else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) { fontesDaAtribuicao(p.left, f); fontesDaAtribuicao(p.left, { valor: p.right }); }
    else if (ts.isObjectLiteralExpression(p)) {
      for (const el of p.properties) {
        if (ts.isShorthandPropertyAssignment(el)) {
          fonte(el.name.text, f ? { de: f, metodo: el.name.text } : null);
          if (el.objectAssignmentInitializer) fonte(el.name.text, { valor: el.objectAssignmentInitializer });
        } else if (ts.isPropertyAssignment(el)) fontesDaAtribuicao(el.initializer, f ? { de: f, metodo: chaveDe(el.name) } : null);
        else if (ts.isSpreadAssignment(el)) fontesDaAtribuicao(el.expression, null);
      }
    } else if (ts.isArrayLiteralExpression(p)) {
      p.elements.forEach((el, i) => fontesDaAtribuicao(ts.isSpreadElement(el) ? el.expression : el, f && !ts.isSpreadElement(el) ? { de: f, metodo: String(i) } : null));
    }
  };
  // Rodada 10: a variável do `for…of` é um elemento do iterável ('*'); a do `for…in` é uma chave (texto).
  const elementoDoLaco = (n) => (ts.isForOfStatement(n) ? { de: { valor: n.expression }, metodo: '[]' } : PROPRIA);
  const coletarFontes = (n) => {
    if (ts.isVariableDeclaration(n)) {
      const laco = n.parent && n.parent.parent && (ts.isForOfStatement(n.parent.parent) || ts.isForInStatement(n.parent.parent));
      if (laco) fontesDoPadrao(n.name, elementoDoLaco(n.parent.parent));
      else if (n.initializer) fontesDoPadrao(n.name, { valor: n.initializer });
    } else if (ts.isParameter(n)) {
      fontesDoPadrao(n.name, EXTERNA);
      if (n.initializer) fontesDoPadrao(n.name, { valor: n.initializer });
    } else if (ts.isBinaryExpression(n) && (n.operatorToken.kind === ts.SyntaxKind.EqualsToken || ATRIBUICOES_LOGICAS.has(n.operatorToken.kind))) {
      fontesDaAtribuicao(n.left, { valor: n.right });
    } else if ((ts.isForOfStatement(n) || ts.isForInStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) fontesDaAtribuicao(n.initializer, elementoDoLaco(n));
    else if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isEnumDeclaration(n) || ts.isFunctionExpression(n) || ts.isClassExpression(n)) && n.name) fonte(n.name.text, PROPRIA);
    else if (ts.isImportSpecifier(n) || ts.isImportClause(n) || ts.isNamespaceImport(n) || ts.isImportEqualsDeclaration(n)) { if (n.name) fonte(n.name.text, EXTERNA); }
    // Rodada 10: o valor do `catch` é o que algum `throw` lançou (guardado: entra nos ESCAPADOS).
    else if (ts.isCatchClause(n) && n.variableDeclaration) fontesDoPadrao(n.variableDeclaration.name, { escapado: true });
    ts.forEachChild(n, coletarFontes);
  };
  coletarFontes(sf);
  // Nomes declarados em QUALQUER escopo (variável, parâmetro, função, classe, enum, import, catch): não são o global
  // homônimo. Só o nome livre (sem declaração em parte alguma) é o próprio global.
  const declaradosEmQualquer = new Set();
  const coletarDeclarados = (n) => {
    if ((ts.isVariableDeclaration(n) || ts.isParameter(n)) && n.name) for (const x of nomesDoPadrao(n.name)) declaradosEmQualquer.add(x);
    else if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isEnumDeclaration(n) || ts.isFunctionExpression(n) || ts.isClassExpression(n)) && n.name) declaradosEmQualquer.add(n.name.text);
    else if ((ts.isImportSpecifier(n) || ts.isImportClause(n) || ts.isNamespaceImport(n) || ts.isImportEqualsDeclaration(n)) && n.name) declaradosEmQualquer.add(n.name.text);
    ts.forEachChild(n, coletarDeclarados);
  };
  coletarDeclarados(sf);
  // O próprio nome conta como o global quando nada o declara; Object/Reflect/Array contam mesmo com homônimo declarado
  // (conservador, como até a r8).
  const SEMPRE_GLOBAIS = new Set(['Object', 'Reflect', 'Array']);
  const resolvidos = new Map();
  /** Rodada 10: candidatos do membro `m` de um candidato `b` ('*' = chave dinâmica). Membro de PRÓPRIO é PRÓPRIO (método
   *  próprio: lacuna declarada); de recipiente literal, os candidatos dos elementos; de global, `Global.m`. */
  // Rodada 10: ESCAPADOS = funções nativas (global ou método de global com efeito: fora de NAO_GUARDAM) guardadas em
  // algum lugar do arquivo: elemento de array/objeto literal, membro atribuído (`o.f = Object.assign`, `a[0] = Array`),
  // argumento de chamada ou `new` (`fns.push(Array)`, `Array.of(Object.assign)`, `m.set(1, Object)`). Como o lugar
  // pode ser lido de volta por qualquer alias, todo membro lido de valor PRÓPRIO, DESCONHECIDO ou recipiente literal pode
  // ser qualquer um deles.
  // Uma função nativa só sai de um valor se entrou nele: o que não é global nem recipiente literal (resultado de chamada
  // nativa, chave não encontrada, iteração) é PRÓPRIO + ESCAPADOS. DESCONHECIDO fica para o que alcança QUALQUER nativa:
  // `.constructor` (Array/Object/Map… de qualquer valor), chave dinâmica (pode ser `constructor`), chave dinâmica do global
  // e o próprio objeto global guardado em algum lugar (`Reflect.get(globalThis, k)` → ESCAPADOS recebe '?').
  const escapados = new Set();
  // Rodada 11: globais em que um DESCONHECIDO foi guardado (o nome declarado leva o MARCADO nos candidatos).
  const marcados = new Set();
  const ITERACAO = '[]';
  const membroDe = (b, m, out) => {
    if (b === MARCADO) { out.add(MARCADO); out.add(DESCONHECIDO); return out; }
    // Global em que um DESCONHECIDO foi guardado (`console.f = q`): o membro pode ser ele.
    if (marcados.has(b)) out.add(DESCONHECIDO);
    if (!semFuncao(b) && !b.includes('.') && m !== ITERACAO) { out.add(`${b}.${m}`); return out; }
    // Membro de 'G.*' (`Object.getOwnPropertyDescriptor(Object, k).value`): qualquer coisa.
    if (m === 'constructor' || m === '*' || b.endsWith('.*')) out.add(DESCONHECIDO);
    if (ehRecipiente(b)) elementosDe(recipientes[Number(b.slice(2, -1))], m, out);
    else out.add(b === DESCONHECIDO || b === EXTERNO ? b : PROPRIO);
    for (const c of escapados) out.add(c);
    return out;
  };
  /** Elementos de array/objeto literal pela chave. Array: índice (número ou '*') dá todos os elementos (conservador, sem
   *  posição); nome (`.at`, `.constructor`) é método do Array: DESCONHECIDO. Objeto: as propriedades com a chave (todas
   *  com '*'); método/acessor é PRÓPRIO; espalhamento, o membro do que é espalhado. Chave dinâmica ou não encontrada
   *  também dá DESCONHECIDO (`{}[k]` pode ser `constructor`, isto é, Object). */
  const emCurso = new Set();
  const elementosDe = (r, m, out) => {
    // Recipiente que se espalha nele mesmo (`const a = [...a]`): a volta não acrescenta nada além do DESCONHECIDO.
    if (emCurso.has(r)) { out.add(DESCONHECIDO); return; }
    emCurso.add(r);
    try { elementosDeLiteral(r, m, out); } finally { emCurso.delete(r); }
  };
  const elementosDeLiteral = (r, m, out) => {
    const indice = m === '*' || m === ITERACAO || /^\d+$/.test(m);
    if (ts.isArrayLiteralExpression(r)) {
      if (!indice) { out.add(PROPRIO); return; }
      for (const el of r.elements) {
        if (ts.isSpreadElement(el)) for (const b of valoresDe(el.expression)) membroDe(b, ITERACAO, out);
        else if (!ts.isOmittedExpression(el)) valoresDe(el, out);
      }
    } else {
      let achou = false;
      for (const p of m === ITERACAO ? [] : r.properties) {
        if (ts.isSpreadAssignment(p)) { for (const b of valoresDe(p.expression)) membroDe(b, m, out); continue; }
        if (!p.name || (m !== '*' && chaveDe(p.name) !== m && chaveDe(p.name) !== '*')) continue;
        achou = true;
        if (ts.isPropertyAssignment(p)) valoresDe(p.initializer, out);
        else if (ts.isShorthandPropertyAssignment(p)) valoresDe(p.name, out);
        else out.add(PROPRIO);
      }
      if (!achou) out.add(PROPRIO);
    }
  };
  /** Candidatos do valor de uma expressão (depende de `resolvidos` para nomes). */
  const valoresDe = (e, out = new Set()) => {
    e = normalizar(e);
    if (!e) { out.add(DESCONHECIDO); return out; }
    if (ts.isIdentifier(e)) {
      const r = resolvidos.get(e.text);
      if (r) for (const c of r) out.add(c);
      if ((!declarados.has(e.text) && !declaradosEmQualquer.has(e.text)) || SEMPRE_GLOBAIS.has(e.text)) out.add(e.text);
      // Rodada 10: nome ainda não resolvido nesta volta do ponto fixo não contribui (as voltas seguintes completam; até a
      // r9 entrava DESCONHECIDO e, pela união, ficava para sempre). Declarado sem fonte (`let x;`) vale `undefined`.
      else if (!fontes.has(e.text)) out.add(PROPRIO);
    } else if (ehAcesso(e)) {
      const a = alvoDe(e, raizes);
      if (a && a.global && a.prof === 0) {
        out.add(a.nome === '*' ? DESCONHECIDO : a.nome);
        if ([...raizes].some((r) => marcados.has(r))) out.add(DESCONHECIDO);
      }
      else {
        const m = ts.isPropertyAccessExpression(e) ? e.name.text : indiceDe(e.argumentExpression);
        for (const b of valoresDe(e.expression)) membroDe(b, m, out);
      }
    } else if (ts.isConditionalExpression(e)) { valoresDe(e.whenTrue, out); valoresDe(e.whenFalse, out); }
    else if (ts.isBinaryExpression(e) && (OPERADORES_LOGICOS.has(e.operatorToken.kind) || ATRIBUICOES_LOGICAS.has(e.operatorToken.kind))) { valoresDe(e.left, out); valoresDe(e.right, out); }
    else if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken) valoresDe(e.right, out);
    else if (ts.isArrayLiteralExpression(e) || ts.isObjectLiteralExpression(e)) out.add(recipiente(e));
    else if (ts.isFunctionExpression(e) || ts.isArrowFunction(e) || ts.isClassExpression(e)) out.add(PROPRIO);
    else if (ts.isAwaitExpression(e)) valoresDe(e.expression, out);
    // Rodada 10: o que uma chamada (`new`, template marcado) devolve. De função PRÓPRIA (declarada, importada, parâmetro,
    // método de valor próprio) ou de módulo (`require`, `import()`) é a lacuna declarada (valor devolvido de função
    // própria; dono vindo de outro arquivo): PRÓPRIO. De global ou método nativo (`Reflect.get(…)`, `Array.of(…)`): só
    // devolve uma nativa que entrou em algum lugar — PRÓPRIO + ESCAPADOS. De valor DESCONHECIDO: DESCONHECIDO.
    else if (ts.isCallExpression(e) && e.expression.kind === ts.SyntaxKind.ImportKeyword) out.add(EXTERNO);
    else if (ts.isCallExpression(e) || ts.isNewExpression(e) || ts.isTaggedTemplateExpression(e)) {
      // Rodada 11: método de recipiente literal devolve ele próprio ou o que contém (`[{ f: q }].at(0)`, `.pop()`, `.slice()`).
      const chamado = ts.isCallExpression(e) ? normalizar(e.expression) : null;
      if (chamado && ehAcesso(chamado)) for (const b of valoresDe(chamado.expression)) if (ehRecipiente(b)) { out.add(b); elementosDe(recipientes[Number(b.slice(2, -1))], '*', out); }
      for (const c of valoresDe(ts.isTaggedTemplateExpression(e) ? e.tag : e.expression)) {
        if (c === MARCADO) out.add(MARCADO);
        else if (c === EXTERNO || c === 'require') out.add(EXTERNO);
        // `new` de classe própria é um objeto local (campos de instância); chamada de função própria é o retorno dela.
        else if (c === PROPRIO) out.add(ts.isNewExpression(e) ? PROPRIO : EXTERNO);
        else if (c === DESCONHECIDO) out.add(DESCONHECIDO);
        // A nativa pode ler membro de um argumento (`Reflect.get(Object, "assign")`): construtor/namespace escapado
        // leva junto os métodos ('G.*').
        else { out.add(PROPRIO); for (const x of escapados) { out.add(x); if (!x.includes('.') && x !== DESCONHECIDO && !raizes.has(x)) out.add(`${x}.*`); } }
      }
    } else if (ts.isYieldExpression(e)) out.add(DESCONHECIDO);
    // Literais, `this`, `super` (o construtor da classe base, que já é valor no `extends`: lacuna como a classe própria),
    // operadores, JSX…: não são função nativa (os membros de `this` passam por membroDe).
    else out.add(PROPRIO);
    return out;
  };
  const valoresDaFonte = (f) => {
    if (!f) return new Set([DESCONHECIDO]);
    if (f.proprio) return new Set([PROPRIO]);
    if (f.externo) return new Set([EXTERNO]);
    if (f.escapado) return new Set([PROPRIO, ...escapados]);
    if (f.valor) return valoresDe(f.valor);
    const out = new Set();
    for (const b of valoresDaFonte(f.de)) membroDe(b, f.metodo, out);
    return out;
  };
  // Valores guardados (para os ESCAPADOS): elementos e propriedades de literais, inicializador de campo de classe, lado
  // direito de atribuição a membro, `throw` e argumentos de toda chamada, `new` e template marcado. Um valor DESCONHECIDO
  // guardado também escapa ('?' nos ESCAPADOS), exceto em literal (o recipiente literal já o devolve pelos elementos) e
  // em argumento de função PRÓPRIA (lacuna declarada: alteração por parâmetro) ou de global sem efeito (`console.log`).
  const guardados = [];
  // `alvos`: onde o valor fica (a raiz recebe o MARCADO se ele contiver DESCONHECIDO); `{ base }` é a base do método chamado.
  const guardar = (e, chamada = null, literal = false, membro = null, alvos = []) => guardados.push({ e: ts.isSpreadElement(e) ? e.expression : e, chamada, literal, membro, alvos });
  /** Acessos a membro escritos por um padrão de atribuição (`[a.f] = v`, `({ g: a.f } = v)`) ou pelo laço (`for (a.f of v)`). */
  const acessosDoPadrao = (p, out = []) => {
    p = semEnvoltorio(p);
    if (!p) return out;
    if (ehAcesso(p)) out.push(p);
    else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) acessosDoPadrao(p.left, out);
    else if (ts.isArrayLiteralExpression(p)) for (const el of p.elements) acessosDoPadrao(ts.isSpreadElement(el) ? el.expression : el, out);
    else if (ts.isObjectLiteralExpression(p)) {
      for (const el of p.properties) {
        if (ts.isPropertyAssignment(el)) acessosDoPadrao(el.initializer, out);
        else if (ts.isSpreadAssignment(el)) acessosDoPadrao(el.expression, out);
      }
    }
    return out;
  };
  // Nomes de membro sob os quais um DESCONHECIDO foi guardado (`o.f = q`, `o[k] = q` → '*', campo `f = q`): só uma
  // chamada por esse nome (`o.f(y, …)`) pode ser a nativa mutadora escondida (análise do I172, mutador conservador).
  const nomesDoDesconhecido = new Set();
  const coletarGuardados = (n) => {
    if (ts.isArrayLiteralExpression(n)) for (const el of n.elements) guardar(el, null, true);
    else if (ts.isPropertyAssignment(n)) guardar(n.initializer, null, true);
    else if (ts.isShorthandPropertyAssignment(n)) guardar(n.name, null, true);
    else if (ts.isPropertyDeclaration(n) && n.initializer) guardar(n.initializer, null, false, chaveDe(n.name));
    else if (ts.isBinaryExpression(n) && (n.operatorToken.kind === ts.SyntaxKind.EqualsToken || ATRIBUICOES_LOGICAS.has(n.operatorToken.kind)) && ehAcesso(semEnvoltorio(n.left))) {
      const l = semEnvoltorio(n.left);
      guardar(n.right, null, false, ts.isPropertyAccessExpression(l) ? l.name.text : indiceDe(l.argumentExpression), [l.expression]);
    }
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && acessosDoPadrao(n.left).length) guardar(n.right, null, false, '*', acessosDoPadrao(n.left).map((x) => x.expression));
    else if (ts.isForOfStatement(n) && acessosDoPadrao(n.initializer).length) guardar(n.expression, null, false, '*', acessosDoPadrao(n.initializer).map((x) => x.expression));
    else if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && n.arguments) {
      const c = normalizar(n.expression);
      // Argumento guardado: fica no primeiro argumento (`Object.assign(a, v)`) ou na base do método (`a.push(v)`).
      for (const a of n.arguments) guardar(a, n.expression, false, null, [...(n.arguments[0] && n.arguments[0] !== a ? [n.arguments[0]] : []), ...(c && ehAcesso(c) ? [{ base: c.expression }] : [])]);
    }
    else if (ts.isThrowStatement(n) && n.expression) guardar(n.expression);
    // As substituições de um template marcado são argumentos da função (`Array.of`${Object.assign}``).
    else if (ts.isTaggedTemplateExpression(n) && ts.isTemplateExpression(n.template)) for (const s of n.template.templateSpans) guardar(s.expression, n.tag);
    ts.forEachChild(n, coletarGuardados);
  };
  coletarGuardados(sf);
  // Nativas com efeito: construtores e namespaces nativos (nome com inicial maiúscula: Object, Array, Map, Reflect,
  // Promise, Error…) e seus métodos, fora de NAO_GUARDAM — são os que devolvem ou guardam o argumento ou alteram o alvo.
  // Os globais de inicial minúscula (`undefined`, `fetch`, `setTimeout`, `console`, `process.env`) não devolvem o
  // argumento nem uma nativa guardada; o próprio objeto global (raiz) é tratado à parte (→ DESCONHECIDO).
  const comEfeito = (c) => {
    if (semFuncao(c)) return false;
    if (raizes.has(c)) return true;
    const i = c.indexOf('.');
    const g = i < 0 ? c : c.slice(0, i);
    if (!/^[A-Z]/.test(g) || g === 'NaN' || g === 'Infinity') return false;
    return i < 0 ? !NAO_GUARDAM.has(c) : !(NAO_GUARDAM.has(c) || NAO_GUARDAM.has(`${g}.*`));
  };
  /** Rodada 10 (análise do I172): função DESCONHECIDA que pode ser uma nativa escondida. Chamada sem nome de método
   *  (`A(x)`, `fns[k](x)`): sempre. Por nome (`o.f(x)`): só quando o DESCONHECIDO vem do próprio membro — elemento de
   *  recipiente literal (`{ f: [][k] }`), `.constructor`/chave dinâmica, DESCONHECIDO guardado (ESCAPADOS) ou objeto marcado —
   *  e não só da base desconhecida (`linhas.filter(Boolean)`): aí o modelo pelo nome do método já cobre a nativa.
   *  Rodada 11: para o mutador, a base EXTERNA (import, parâmetro, retorno de função própria) não conta — é lacuna declarada,
   *  exceto se o DESCONHECIDO foi guardado sob este nome. O custo de cobri-la está medido no LEIA-PRIMEIRO. */
  const ocultaNoMembro = (c, mutador = false) => {
    if (!ts.isPropertyAccessExpression(c)) return true;
    const out = new Set();
    // Rodada 11: base DESCONHECIDA (o que `q({}, { f: q })` devolve, valor do `yield`): com um DESCONHECIDO guardado em
    // algum lugar, o membro dela pode ser esse valor. Sem nada guardado, o nome do método segue o modelo pelo nome.
    if (mutador && escapados.has(DESCONHECIDO) && valoresDe(c.expression).has(DESCONHECIDO)) return true;
    for (const b of valoresDe(c.expression)) if (b !== DESCONHECIDO && !(mutador && b === EXTERNO)) membroDe(b, c.name.text, out);
    return out.has(DESCONHECIDO) || (mutador && nomesDoDesconhecido.has(c.name.text));
  };
  /** Raiz de uma cadeia de acessos (`a.n[0]` → `a`). */
  const raizDoAlvo = (e) => { e = normalizar(e); while (e && ehAcesso(e)) e = normalizar(e.expression); return e; };
  /** O argumento pode ser guardado de fato: a função chamada é DESCONHECIDA, nativa com efeito ou método que guarda. Para
   *  marcar o alvo, o DESCONHECIDO da função precisa vir do próprio membro: `NextResponse.json(v, i)` (base EXTERNA) só tem
   *  o DESCONHECIDO dos ESCAPADOS, e o que devolve é a lacuna declarada. */
  const chamadaGuarda = (chamada, paraMarcar = false) => {
    const c = normalizar(chamada);
    const metodo = !c ? null : ts.isPropertyAccessExpression(c) ? c.name.text : ts.isElementAccessExpression(c) ? indiceDe(c.argumentExpression) : null;
    // `it.next(v)`, `it.throw(v)` e `it.return(v)` entregam v ao gerador.
    return METODOS_QUE_GUARDAM.has(metodo) || METODOS_DO_GERADOR.has(metodo) || [...valoresDe(chamada)].some((f) => (f === DESCONHECIDO && (!paraMarcar || ocultaNoMembro(c, true))) || comEfeito(f));
  };
  /** Rodada 11: a raiz do alvo recebe o MARCADO (nome) ou entra em `marcados` (global). Devolve se algo mudou. O namespace
   *  de uma nativa (`Object` em `Object.assign(a, v)`) não é onde o valor fica. */
  const marcarAlvo = (al) => {
    const r = raizDoAlvo(al.base ?? al);
    if (!r) return false;
    const cs = valoresDe(r);
    if (al.base && [...cs].some((b) => !semFuncao(b))) return false;
    let mudou = false;
    for (const b of cs) if (!semFuncao(b) && !b.includes('.') && !marcados.has(b)) { marcados.add(b); mudou = true; }
    if (ts.isIdentifier(r)) {
      const s = resolvidos.get(r.text) ?? new Set();
      resolvidos.set(r.text, s);
      if (!s.has(MARCADO)) { s.add(MARCADO); mudou = true; }
    }
    return mudou;
  };
  /** Candidatos e, de cada recipiente literal entre eles, todos os elementos (recursivo). */
  const conteudoDe = (cs) => {
    const out = new Set(cs), fila = [...cs];
    while (fila.length) {
      const c = fila.pop();
      if (!ehRecipiente(c)) continue;
      const ds = new Set();
      elementosDe(recipientes[Number(c.slice(2, -1))], '*', ds);
      for (const d of ds) if (!out.has(d)) { out.add(d); fila.push(d); }
    }
    return out;
  };
  for (let mudou = true; mudou;) {
    mudou = false;
    for (const [nome, fs] of fontes) {
      const s = resolvidos.get(nome) ?? new Set();
      const antes = s.size;
      for (const f of fs) for (const c of valoresDaFonte(f)) s.add(c);
      resolvidos.set(nome, s);
      if (s.size !== antes) mudou = true;
    }
    const antes = escapados.size;
    for (const { e, chamada, literal, membro, alvos } of guardados) {
      const cs = valoresDe(e);
      for (const c of cs) if (comEfeito(c)) escapados.add(c);
      // O nome só é lido depois do ponto fixo (chamadas), então não precisa de nova volta.
      if (membro !== null && conteudoDe(cs).has(DESCONHECIDO)) nomesDoDesconhecido.add(membro);
      // Rodada 11 (P2-R10-01): o nome externo não basta (`a.n = { f: q }` chamado por `a.n.f`; `o[k] = q`; `a.push({ f: q })`):
      // o objeto que recebeu o DESCONHECIDO fica marcado e o mutador oculto vale para todo membro dele.
      if (!literal && conteudoDe(cs).has(DESCONHECIDO) && (!chamada || chamadaGuarda(chamada, true))) for (const al of alvos) if (marcarAlvo(al)) mudou = true;
      // Recipiente literal guardado fora de literal (`Object.assign({}, { f: q })`, `o.a = [q]`): o modelo do recipiente não
      // acompanha o valor para dentro da nativa ou do membro, então o DESCONHECIDO de dentro (em qualquer nível) conta.
      if (literal || escapados.has(DESCONHECIDO) || !conteudoDe(cs).has(DESCONHECIDO)) continue;
      // DESCONHECIDO guardado: em membro, campo, `throw`; em argumento, só de nativa com efeito, de função DESCONHECIDA
      // ou de método que guarda (`a.push(v)`, `m.set(k, v)`; `a[k](v)` já é função DESCONHECIDA pela chave dinâmica).
      if (!chamada || chamadaGuarda(chamada)) escapados.add(DESCONHECIDO);
    }
    // O próprio objeto global guardado (`f(globalThis)`, `[window]`): o que sai dele pode ser qualquer nativa.
    if ([...escapados].some((c) => raizes.has(c))) escapados.add(DESCONHECIDO);
    if (escapados.size !== antes) mudou = true;
  }
  /** Rodada 9 (P2-R8-01): chamada normalizada UMA vez (envoltório, vírgula): candidatos da função chamada (`Array`,
   *  `Object.assign`, '?') e, quando o callee é acesso, o método ('*' para índice dinâmico) e a base. */
  const chamadaDe = (callee) => {
    const c = normalizar(callee);
    if (!c) return null;
    const metodo = ts.isPropertyAccessExpression(c) ? c.name.text : ts.isElementAccessExpression(c) ? indiceDe(c.argumentExpression) : null;
    return { funcao: valoresDe(c), metodo, base: metodo === null ? null : c.expression, callee: c, oculta: () => ocultaNoMembro(c), ocultaMutador: () => ocultaNoMembro(c, true) };
  };
  /** Rodada 11: argumento que não guarda função em lugar nenhum (string, número, booleano, null; regex não, desde a rodada 12): uma nativa mutadora
   *  chamada só com ele não muda o que o alvo executa (`Object.assign(y, "a")` copia caracteres), e como alvo é descartado. */
  const primitivo = (a) => {
    const e = semEnvoltorio(a);
    return !!e && (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e) || ts.isTemplateExpression(e) || ts.isPrefixUnaryExpression(e)
      || e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword || e.kind === ts.SyntaxKind.NullKeyword);
  };
  /** 'Object.assign' → ['Object', 'assign']; global sem método ou '?' → [nome, null]. */
  const dividir = (c) => { const i = c.indexOf('.'); return i > 0 ? [c.slice(0, i), c.slice(i + 1)] : [c, null]; };
  /** Base de uma cadeia de acessos que não começa num nome (`[x][0].a` → `[x]`, 2 acessos). */
  const baseDosAcessos = (e) => {
    let k = 0;
    for (e = semEnvoltorio(e); e && ehAcesso(e); e = semEnvoltorio(e.expression)) k++;
    return { base: e, k };
  };
  /** Raízes que o valor pode carregar (o próprio alvo, ou o que está dentro de array, objeto, condicional, ||/??/&&). */
  // `nivel`: quantos recipientes (array/objeto literal) separam o valor da raiz; o espalhamento (`[...x]`, `{ ...x }`) é cópia
  // rasa: os membros de x ficam no nível dos elementos, e x em si não é compartilhado.
  const raizesDoValor = (e, nivel = 0, out = []) => {
    if (!e) return out;
    const a = alvoDe(e, raizes);
    // `undefined` não declarado no módulo é o primitivo: não tem membro para alterar.
    if (a && a.nome === 'undefined' && !a.global && !declarados.has('undefined')) return out;
    // Rodada 13 (P2-R12-01): valor lido de protótipo (`C.prototype`, `o.__proto__`, chave dinâmica, `getPrototypeOf`, função
    // oculta, chamada sobre eles) carrega a raiz do protótipo sem nome por onde for: reatribuição, recipiente, padrão. Ela aponta
    // para global, mas não torna impuro nenhum global. A declaração e a chamada deixaram de ter regra própria.
    if (passaPorPrototipo(e)) out.push({ nome: PROTOTIPO_SEM_NOME, global: false, prof: 0, nivel });
    if (a) { out.push({ ...a, nivel }); return out; }
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression?.(e) || ts.isTypeAssertionExpression(e) || ts.isAwaitExpression(e)) raizesDoValor(e.expression, nivel, out);
    else if (ehAcesso(e)) {
      // Rodada 7: acesso sobre o que não é nome (`[x][0]`, `(c ? x : y).a`): as raízes da base, k acessos abaixo.
      const { base, k } = baseDosAcessos(e);
      // (Raiz em nível desconhecido cai no segundo ramo com prof acima do teto: segue desconhecida.)
      for (const r of raizesDoValor(base)) out.push(r.nivel >= k ? { ...r, nivel: nivel + r.nivel - k } : { ...r, nivel, prof: r.prof + k - r.nivel });
    } else if (ts.isNewExpression(e) || ts.isCallExpression(e)) raizesDaChamada(e, nivel, out);
    else if (ts.isPropertyAssignment(e)) raizesDoValor(e.initializer, nivel, out);
    // Rodada 7 (P2-R6-02): `{ x }` é `{ x: x }`; o nome passa pela mesma resolução (global → GLOBAL_INTEIRO, `undefined`).
    else if (ts.isShorthandPropertyAssignment(e)) raizesDoValor(e.name, nivel, out);
    else if (ts.isSpreadElement(e) || ts.isSpreadAssignment(e)) espalhar(e.expression, nivel, out);
    else if (ts.isConditionalExpression(e)) { raizesDoValor(e.whenTrue, nivel, out); raizesDoValor(e.whenFalse, nivel, out); }
    else if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind;
      if (OPERADORES_LOGICOS.has(k) || ATRIBUICOES_LOGICAS.has(k)) { raizesDoValor(e.left, nivel, out); raizesDoValor(e.right, nivel, out); }
      else if (k === ts.SyntaxKind.CommaToken || k === ts.SyntaxKind.EqualsToken) raizesDoValor(e.right, nivel, out);
    } else if (ts.isArrayLiteralExpression(e)) for (const c of e.elements) raizesDoValor(c, nivel + 1, out);
    else if (ts.isObjectLiteralExpression(e)) for (const c of e.properties) {
      raizesDoValor(c, nivel + 1, out);
      if (ts.isPropertyAssignment(c) && chaveDe(c.name) === '__proto__') raizesDoValor(c.initializer, nivel, out);
    }
    // Rodada 7: campo estático de classe anônima (`const C = class { static z = x }`) é membro do valor.
    else if (ts.isClassExpression(e)) { for (const m of e.members) if (ts.isPropertyDeclaration(m) && m.initializer && estatico(m)) raizesDoValor(m.initializer, nivel + 1, out); }
    return out;
  };
  // Espalhar copia um nível: o que estava a r.nivel >= 1 do valor espalhado sobe um nível (literal espalhado some), e a raiz
  // que é o próprio valor deixa de ser compartilhada (só os membros dela, um acesso abaixo).
  /** Rodada 8 (P2-R7-01): o que um construtor ou fábrica guarda no valor que devolve. Com modelo: Map/Set/WeakMap/WeakSet
   *  e Array.from/Object.values (níveis do argumento), Array/Array.of (cada argumento um nível dentro), Object.entries (um
   *  nível a mais), Object.assign/freeze/seal/preventExtensions (o próprio alvo). Outro `new` (classe própria, de pacote
   *  ou global sem modelo) guarda os argumentos em nível DESCONHECIDO. Rodada 9: ver o recuo abaixo; valor devolvido de
   *  função própria ou de método próprio de valor segue lacuna declarada. */
  // Rodada 9: cada candidato da função chamada aplica o seu modelo; candidato sem modelo (função própria, de pacote,
  // método de valor, '?', `Object.fromEntries`…) faz o recuo: o valor devolvido pode conter qualquer argumento ou a base
  // do método, em nível DESCONHECIDO (isso também fecha, de forma conservadora, a fábrica Array/Object alcançada por
  // caminho que a resolução não segue).
  const raizesDaChamada = (e, nivel, out) => {
    const args = e.arguments ?? [];
    const todos = (n) => { for (const a of args) raizesDoValor(a, n, out); };
    const acessar = (x, k, n) => {
      for (const r of raizesDoValor(x)) out.push(nivelDesconhecido(r) ? r : r.nivel >= k ? { ...r, nivel: n + r.nivel - k } : { ...r, nivel: n, prof: r.prof + k - r.nivel });
    };
    const novo = ts.isNewExpression(e);
    const ch = novo ? { funcao: valoresDe(e.expression), metodo: null, base: null, callee: null } : chamadaDe(e.expression);
    let semModelo = !ch;
    // Recuo só onde a lacuna declarada (valor devolvido de função PRÓPRIA ou de método próprio de valor) não se aplica:
    // `new` sem modelo, função global livre ou método de global sem modelo (fora dos que não guardam nada), callee
    // dinâmico (`fns[0](x)`, `(c ? f : g)(x)`, `f()(x)`) e método de recipiente ou com nome de fábrica de Object/Array/
    // Reflect sobre valor desconhecido (`[Object][0].getPrototypeOf(x)`).
    // Rodada 10 (P2-R9-01): nome cujo valor é DESCONHECIDO (`const [A] = f()`) também recua; só o PRÓPRIO comprovado
    // (lacuna declarada) não. `.constructor(x)` de qualquer valor pode ser Array/Object: recua como as fábricas.
    const recuar = (g, m) => {
      if (novo) return true;
      if (semDono(g)) {
        const c = ch.callee;
        if (!c || (!ts.isIdentifier(c) && !ts.isPropertyAccessExpression(c))) return true;
        if (g === DESCONHECIDO && ch.oculta()) return true;
        if (ts.isIdentifier(c)) return false;
        return NOMES_DE_FABRICA.has(ch.metodo) || ch.metodo === 'flat' || ch.metodo === 'constructor';
      }
      return !(NAO_GUARDAM.has(m === null ? g : `${g}.${m}`) || (m !== null && NAO_GUARDAM.has(`${g}.*`)));
    };
    for (const c of ch ? ch.funcao : []) {
      const [g, m] = dividir(c);
      if (novo && m === null && CONSTRUTORES_DE_ITERAVEL.has(g)) { if (args[0]) raizesDoValor(args[0], nivel, out); }
      else if (g === 'Array' && (m === null || m === 'of')) todos(nivel + 1);
      else if (g === 'Array' && m === 'from') { if (args[0]) raizesDoValor(args[0], nivel, out); }
      // `Object(x)` e `new Object(x)` devolvem o próprio x quando é objeto.
      else if (g === 'Object' && (m === null || IDENTIDADE_DE_OBJECT.has(m) || m === 'assign')) {
        if (args[0]) raizesDoValor(args[0], nivel, out);
        if (m === 'assign') for (const s of args.slice(1)) espalhar(s, nivel + 1, out);
      } else if (g === 'Object' && FABRICAS_DE_OBJECT.has(m)) { if (args[0]) raizesDoValor(args[0], nivel + FABRICAS_DE_OBJECT.get(m), out); }
      else if ((g === 'Object' || g === 'Map') && m === 'groupBy') { if (args[0]) raizesDoValor(args[0], nivel + 1, out); }
      else if ((g === 'Reflect' && m === 'get') || ((g === 'Object' || g === 'Reflect') && m === 'getPrototypeOf')) { if (args[0]) acessar(args[0], 1, nivel); }
      else if ((g === 'Object' || g === 'Reflect') && m === 'getOwnPropertyDescriptor') { if (args[0]) acessar(args[0], 1, nivel + 1); }
      else if (g === 'Object' && m === 'getOwnPropertyDescriptors') {
        if (args[0]) acessar(args[0], 1, nivel + 2);
        // Rodada 15 (P2-R14-02): a coleção traz o protótipo do argumento em `.prototype.value`, dois níveis dentro, sem chave
        // que o nomeie (`Object.values(…)[2].value`): a raiz do protótipo sem nome nesse nível. Só o recipiente literal
        // (objeto/array sem `prototype` próprio; a chave escrita nele já é membro rastreado) fica de fora.
        if (args[0] && [...valoresDe(args[0])].some((v) => !ehRecipiente(v))) out.push({ nome: PROTOTIPO_SEM_NOME, global: false, prof: 0, nivel: nivel + 2 });
      }
      else if (recuar(g, m)) semModelo = true;
      // Método de recipiente sobre valor (não de global): o modelo da tabela, sobre a base.
      if (semDono(g) && ch.base && METODOS_DE_RECIPIENTE.has(ch.metodo)) {
        const tipo = METODOS_DE_RECIPIENTE.get(ch.metodo);
        // Map: chave e valor ficam no par [chave, valor] (nível 2), como na iteração, no construtor e no set; o get lê lá.
        if (tipo === 'ELEMENTO') acessar(ch.base, ch.metodo === 'get' ? 2 : 1, nivel);
        else if (tipo === 'MESMO') {
          raizesDoValor(ch.base, nivel, out);
          // Rodada 10: o que `add`/`set`/`fill` guardam, no nível em que fica (par do Map = 2); espalhado: todos.
          if (METODOS_QUE_GUARDAM.has(ch.metodo)) {
            const [ini, fim] = args.some((a) => ts.isSpreadElement(a)) ? [0] : METODOS_QUE_GUARDAM.get(ch.metodo);
            for (const a of args.slice(ini, fim)) raizesDoValor(a, nivel + (ch.metodo === 'set' ? 2 : 1), out);
          }
        } else if (tipo === 'PROXIMO') acessar(ch.base, 1, nivel + 1);
        else {
          espalhar(ch.base, nivel + 1, out);
          // Map.values()/keys() devolvem o valor/a chave do par (um nível acima da iteração do Map).
          if (ch.metodo === 'values' || ch.metodo === 'keys') espalhar(ch.base, nivel, out);
          for (const a of args) { raizesDoValor(a, nivel + 1, out); espalhar(a, nivel + 1, out); }
        }
      }
    }
    if (semModelo) {
      const daBase = ch && ch.base && (ch.metodo === '*' || ch.metodo === 'flat');
      for (const x of [...args, ...(daBase ? [ch.base] : [])]) for (const r of raizesDoValor(x)) out.push({ ...r, nivel: NIVEL_DESCONHECIDO });
    }
    return out;
  };
  const espalhar = (e, nivel, out = []) => {
    for (const r of raizesDoValor(e)) out.push(nivelDesconhecido(r) ? r : r.nivel >= 1 ? { ...r, nivel: nivel + r.nivel - 1 } : { ...r, nivel, prof: r.prof + 1 });
    return out;
  };
  /** Raízes alteradas por uma escrita em `e` que desce mais `extra` níveis (`Object.assign(e, …)` = 1), com `prof` =
   *  acessos dentro da raiz. Base que não é nome (`[x][0].f`, `(c ? x : y).f`) segue as raízes dela. */
  const alvosDeEscrita = (e, extra = 0) => {
    // Rodada 13 (P2-R12-02): o alvo efetivo de cada escrita (atribuição, padrão, `for…of`, mutador) que passa por protótipo.
    const out = passaPorPrototipo(e) ? [{ nome: PROTOTIPO_SEM_NOME, global: false, prof: extra + 1 }] : [];
    const a = alvoDe(e, raizes);
    if (a) return [...out, { ...a, prof: a.prof + extra }];
    const { base, k } = baseDosAcessos(e);
    for (const r of raizesDoValor(base)) if (k + extra > r.nivel) out.push({ nome: r.nome, global: r.global, prof: r.prof + k + extra - r.nivel });
    return out;
  };
  const marcarMembro = (e, extra = 0) => {
    for (const a of alvosDeEscrita(e, extra)) {
      if (a.global) globais.add(a.nome);
      if (a.nome !== '*') somarMembro(a.nome, a.prof);
    }
  };
  const marcar = (e) => {
    if (!e) return;
    if (ts.isIdentifier(e)) nomes.add(e.text);
    else if (ts.isPropertyAssignment(e)) marcar(e.initializer);
    else if (ts.isShorthandPropertyAssignment(e)) nomes.add(e.name.text);
    else if (ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e) || ts.isSpreadElement(e) || ts.isSpreadAssignment(e)) ts.forEachChild(e, marcar);
    else if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken) marcar(e.left);
    else marcarMembro(e);
  };
  // Cada alias liga o nome à raiz com o deslocamento de nível (recipientes do valor menos níveis do padrão). A alteração
  // de profundidade d no alias só chega à raiz se passar dos recipientes (d - desloc >= 1); lá ela tem profundidade
  // d - desloc + prof (prof = acessos no próprio valor, como em `y = x.a`).
  const aliases = [];
  // Rodada 12 (P2-R11-01): o que fica guardado em global (`RegExp.prototype.a = x`) é alcançável sem nome, por herança
  // (`/a/.a`, `({}).a`). `apontaGlobal`: nome que é o global ou membro dele (`const p = Object.prototype`).
  const guardadosNoNome = [], apontaGlobal = [];
  /** A expressão passa por um protótipo: `C.prototype`, `o.__proto__`, `Object.getPrototypeOf(o)` ou chave dinâmica, que
   *  pode ser `__proto__` (`({})[k].a = x`). */
  const passaPorPrototipo = (e) => {
    for (e = semEnvoltorio(e); e;) {
      if (ts.isPropertyAccessExpression(e)) {
        if (e.name.text === 'prototype' || e.name.text === '__proto__') return true;
        e = semEnvoltorio(e.expression);
      } else if (ts.isElementAccessExpression(e)) {
        const m = indiceDe(e.argumentExpression);
        if (m === '*' || m === 'prototype' || m === '__proto__') return true;
        e = semEnvoltorio(e.expression);
      } else if (ts.isCallExpression(e)) {
        const c = semEnvoltorio(e.expression);
        if (c && ((ts.isPropertyAccessExpression(c) && c.name.text === 'getPrototypeOf') || (ts.isElementAccessExpression(c) && indiceDe(c.argumentExpression) === 'getPrototypeOf'))) return true;
        if (c && [...valoresDe(c)].some((v) => v.endsWith('.getPrototypeOf') || (v === DESCONHECIDO && chamadaDe(c)?.oculta()))) return true;
        // Rodada 14 (P2-R13-02): `Reflect.get(C, "prototype")` e o descritor da chave (por nome ou alias), com chave de
        // protótipo ou dinâmica.
        if (c && CHAVES_DE_PROTOTIPO.has(indiceDe(e.arguments[1])) && [...valoresDe(c)].some((v) => LEITORES_DE_CHAVE.has(v))) return true;
        // Rodada 15 (P2-R14-01): o método dinâmico de Reflect/Object (`Reflect[k]`, `{ [k]: g } = Reflect`, alias dele) pode
        // ser qualquer leitor, inclusive da coleção de descritores, com ou sem chave: o protótipo em qualquer nível.
        if (c && [...valoresDe(c)].some((v) => LEITORES_DINAMICOS.has(v))) return true;
        e = c;
      } else return false;
    }
    return false;
  };
  /** O valor fica em protótipo: alcançável por herança, em nível desconhecido. */
  const guardarNoPrototipo = (de) => { for (const d of de) if (!d.global && d.nome !== '*') somarMembro(d.nome, TETO); };
  const ligarRaizes = (alvos, de) => {
    for (const a of alvos) for (const d of de) {
      aliases.push([a.nome, d, d.nivel - a.prof]);
      // Rodada 13: só o que fica DENTRO do alvo (deslocamento > 0) é guardado nele; ler um elemento (`for (const c of y[k])`,
      // `const [c] = y`) não guarda nada em c. Rodada 14 (P2-R13-01): escrita em membro do alvo (`[p.a] = y`, `for (p.a of y)`,
      // inclusive no protótipo) guarda o que vem da origem em qualquer deslocamento.
      if ((d.nivel - a.prof > 0 || a.membro) && !d.global) guardadosNoNome.push([a, d]);
      // O global pode estar dentro do recipiente (`q = [Object.prototype]; q[0].a = x`): quem o contém também aponta para ele.
      apontaGlobal.push([a.nome, d, a.prof]);
    }
  };
  /** Rodada 14 (P2-R13-02): destinos de um padrão que recebem uma chave de protótipo (`{ prototype: p }`, `{ __proto__: p }`,
   *  `{ [k]: p }`), em qualquer nível do padrão, de declaração ou de atribuição. */
  const protoDoPadrao = (e, out = []) => {
    if (!e) return out;
    if (ts.isObjectBindingPattern(e)) for (const el of e.elements) {
      if (CHAVES_DE_PROTOTIPO.has(el.propertyName ? chaveDe(el.propertyName) : chaveDe(el.name))) out.push(el.name);
      protoDoPadrao(el.name, out);
    } else if (ts.isArrayBindingPattern(e)) { for (const el of e.elements) if (!ts.isOmittedExpression(el)) protoDoPadrao(el.name, out); }
    else if (ts.isObjectLiteralExpression(e)) for (const p of e.properties) {
      if (ts.isPropertyAssignment(p)) { if (CHAVES_DE_PROTOTIPO.has(chaveDe(p.name))) out.push(p.initializer); protoDoPadrao(semEnvoltorio(p.initializer), out); }
      else if (ts.isShorthandPropertyAssignment(p) && CHAVES_DE_PROTOTIPO.has(p.name.text)) out.push(p.name);
    } else if (ts.isArrayLiteralExpression(e)) { for (const x of e.elements) protoDoPadrao(semEnvoltorio(ts.isSpreadElement(x) ? x.expression : x), out); }
    // O padrão com default (`{ prototype: p } = C` dentro do padrão) é atribuição própria: a visita o liga sozinha.
    return out;
  };
  const ligar = (padrao, valor, prof = 0) => {
    ligarRaizes(alvosDoPadrao(padrao, prof, [], alvosDeEscrita), raizesDoValor(valor));
    for (const t of protoDoPadrao(semEnvoltorio(padrao))) ligarRaizes(alvosDoPadrao(t, 0, [], alvosDeEscrita), [{ nome: PROTOTIPO_SEM_NOME, global: false, prof: 0, nivel: 0 }]);
  };
  /** Valores guardados DENTRO de `alvo` (`Object.assign(alvo, …)`, `alvo.push(…)`): já vêm com o nível em que ficam. */
  // Rodada 10 (P2-R9-02, varredura): alvo sem nome (`s.add(a).add(x)`, `Object.assign(m.set(1, a), …)`) guarda nas raízes
  // que ele É (nível 0, ou nível desconhecido); recipiente novo que só contém a raiz (`[s].push(x)`) não a altera.
  const guardarEm = (alvo, de) => {
    const a = alvoDe(alvo, raizes);
    if (passaPorPrototipo(alvo)) guardarNoPrototipo(de);
    const alvos = a ? [a] : raizesDoValor(alvo).filter((r) => r.nivel === 0 || nivelDesconhecido(r));
    ligarRaizes(alvos.map((r) => ({ nome: r.nome, global: r.global, prof: -r.prof })), de);
  };
  const visitar = (n) => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      marcar(n.left);
      if (n.operatorToken.kind === ts.SyntaxKind.EqualsToken || ATRIBUICOES_LOGICAS.has(n.operatorToken.kind)) ligar(n.left, n.right);
    }
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) marcar(n.operand);
    if (ts.isDeleteExpression(n)) marcarMembro(n.expression);
    if ((ts.isForOfStatement(n) || ts.isForInStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) marcar(n.initializer);
    // Rodada 7: `for (const v of y)` é `const [v] = y` a cada volta.
    if (ts.isForOfStatement(n)) for (const p of ts.isVariableDeclarationList(n.initializer) ? n.initializer.declarations.map((d) => d.name) : [n.initializer]) ligar(p, n.expression, 1);
    const ch = ts.isCallExpression(n) ? chamadaDe(n.expression) : null;
    if (ch) {
      const args = n.arguments;
      // Rodada 9 (P2-R8-02): cada candidato Object.m/Reflect.m aplica o mutador; qualquer outro candidato (método de valor,
      // '?') aplica os métodos que guardam. Base desconhecida com nome de mutador próprio de Object/Reflect (`O.assign`
      // com O importado ou guardado num recipiente) aplica o mutador também (recuo conservador).
      const mutadores = new Set();
      let outro = false;
      for (const c of ch.funcao) {
        const [g, m] = dividir(c);
        if ((g === 'Object' || g === 'Reflect') && m !== null) mutadores.add(`${g}.${m}`);
        else outro = true;
        if (semDono(g) && ch.metodo !== null && MUTADORES_PROPRIOS.has(ch.metodo)) mutadores.add(`${ch.metodo === 'deleteProperty' ? 'Reflect' : 'Object'}.${ch.metodo}`);
        // Rodada 10 (P2-R9-01): função de valor DESCONHECIDO chamada sem nome de método (`assign(y, …)` com
        // `const [assign] = Reflect.get(…)`, `fns[k](y, …)`, `Array.of(Object.assign)[0](y, …)`) pode ser qualquer mutador
        // de Object/Reflect: o do método dinâmico. (Nome de método por ponto segue o modelo pelo nome e pelos ESCAPADOS.)
        // Rodada 11: todo mutador tem alvo e mais um argumento; com argumento espalhado as posições não são conhecidas.
        const comValor = args.some((a) => ts.isSpreadElement(a)) || args.slice(1).some((a) => !primitivo(a));
        if (g === DESCONHECIDO && comValor && ch.ocultaMutador()) mutadores.add('Object.*');
      }
      // Rodada 9 (varredura): argumento espalhado (`Object.assign(...[y, { a: x }])`) desloca as posições: com mutador, todo
      // argumento pode ser o alvo e todo o resto pode ser guardado nele, em nível desconhecido.
      const espalhado = args.some((a) => ts.isSpreadElement(a));
      if (espalhado && mutadores.size) {
        const todos = args.flatMap((a) => raizesDoValor(a)).map((r) => ({ ...r, nivel: NIVEL_DESCONHECIDO }));
        for (const a of args) {
          marcarMembro(a, 1);
          ligarRaizes(alvosDeEscrita(a, 1).map((x) => ({ nome: x.nome, prof: 1 - x.prof })), todos);
        }
      }
      for (const c of espalhado ? [] : mutadores) {
        const [dono, metodo] = dividir(c);
        if (metodo === '*' && args[0]) {
          // Rodada 8: método dinâmico de Object/Reflect: pode ser qualquer mutador; o que entra fica em nível desconhecido.
          marcarMembro(args[0], 1);
          guardarEm(args[0], args.slice(1).flatMap((a) => raizesDoValor(a)).map((r) => ({ ...r, nivel: NIVEL_DESCONHECIDO })));
        } else if (MUTADORES.has(metodo) && args[0]) {
          // O primeiro argumento tem os MEMBROS alterados (um nível abaixo dele).
          marcarMembro(args[0], 1);
          // Rodada 7: o que o mutador guarda no alvo vira alias dele.
          if (metodo === 'assign') guardarEm(args[0], args.slice(1).flatMap((s) => espalhar(s, 1)));
          else if (metodo === 'setPrototypeOf' && args[1]) guardarEm(args[0], espalhar(args[1], 1));
          else if (metodo === 'set' && dono === 'Reflect' && args[2]) guardarEm(args[0], raizesDoValor(args[2], 1));
          else if (metodo === 'defineProperty' && args[2]) guardarEm(args[0], raizesDoValor(args[2]));
          else if (metodo === 'defineProperties' && args[1]) guardarEm(args[0], raizesDoValor(args[1]).map((r) => ({ ...r, nivel: r.nivel - 1 })));
        }
      }
      if (outro && ch.metodo !== null && METODOS_QUE_GUARDAM.has(ch.metodo)) {
        // Rodada 7: `y.push(x)`, `y.splice(i, n, x)`: o valor guardado fica um nível dentro do objeto; rodada 9: `m.set(k, x)`
        // guarda chave e valor no par (dois níveis), como a iteração, o construtor e o get do Map. Guardar
        // não altera o que já estava lá (guardar algo impuro já é chamada impura); só liga o alias.
        // Com argumento espalhado, as posições não são conhecidas: todos os argumentos entram.
        const [ini, fim] = args.some((a) => ts.isSpreadElement(a)) ? [0] : METODOS_QUE_GUARDAM.get(ch.metodo);
        guardarEm(ch.base, args.slice(ini, fim).flatMap((a) => raizesDoValor(a, ch.metodo === 'set' ? 2 : 1)));
      } else if (outro && ch.metodo === '*') {
        // Rodada 8: `y[k](x)`: pode ser qualquer método que guarda; todos os argumentos ficam um nível dentro.
        guardarEm(ch.base, args.flatMap((a) => raizesDoValor(a, 1)));
      }
    }
    if (ts.isVariableDeclaration(n) && n.initializer) ligar(n.name, n.initializer);
    // Rodada 6 (P2-R5-02): `const { a: y = x } = …` e `function f(y = x)`: o padrão recebe o default.
    if ((ts.isBindingElement(n) || ts.isParameter(n)) && n.initializer) ligar(n.name, n.initializer);
    // Rodada 7 (P2-R6-01): `({ y = x } = …)`: o default abreviado da atribuição fica em objectAssignmentInitializer.
    if (ts.isShorthandPropertyAssignment(n) && n.objectAssignmentInitializer) ligar(n.name, n.objectAssignmentInitializer);
    // Rodada 7: `class C { static z = x }`: x fica um nível dentro de C.
    if (ts.isPropertyDeclaration(n) && n.initializer && estatico(n) && ts.isClassDeclaration(n.parent) && n.parent.name) {
      ligarRaizes([{ nome: n.parent.name.text, prof: 0 }], raizesDoValor(n.initializer, 1));
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  // Rodada 7: alteração feita em outro arquivo sobre um valor deste entra como membro alterado, com a profundidade.
  for (const [nome, prof] of sementes ?? []) somarMembro(nome, prof);
  // Rodada 12: valor guardado em global: alterado em nível desconhecido.
  const nomesDeGlobal = new Set();
  const ehGlobal = (x) => x.global || (!declarados.has(x.nome) && !declaradosEmQualquer.has(x.nome));
  for (let mudou = true; mudou;) {
    mudou = false;
    for (const [nome, d] of apontaGlobal) if ((ehGlobal(d) || nomesDeGlobal.has(d.nome)) && !nomesDeGlobal.has(nome)) { nomesDeGlobal.add(nome); mudou = true; }
  }
  // Recipiente local só com o global que recebe (`o.f = fetch`) não o altera; se já continha outro, pode guardar dentro dele (`q = [Object]; q.a = console`).
  const deGlobal = (o) => ehGlobal(o) || nomesDeGlobal.has(o.nome);
  const outroGlobal = (a, d) => apontaGlobal.some(([n, o, p]) => n === a.nome && o.nome !== d.nome && p >= 0 && deGlobal(o));
  for (const [a, d] of guardadosNoNome) if ((ehGlobal(a) || nomesDeGlobal.has(a.nome)) && d.nome !== '*' && (ehGlobal(a) || !deGlobal(d) || (a.prof < 0 && outroGlobal(a, d)))) somarMembro(d.nome, TETO);
  for (let mudou = true; mudou;) {
    mudou = false;
    for (const [alias, de, desloc] of aliases) {
      const d = membros.get(alias) ?? 0;
      const alem = d >= TETO ? TETO : d - desloc;
      if (!membros.has(alias) || alem < 1) continue;
      const prof = alem >= TETO ? TETO : alem + de.prof;
      if (de.global && !globais.has(de.nome)) { globais.add(de.nome); mudou = true; }
      if (de.nome !== '*' && somarMembro(de.nome, prof)) mudou = true;
    }
  }
  membros.delete(PROTOTIPO_SEM_NOME);
  if (membros.has(GLOBAL_INTEIRO)) { globais.add('*'); membros.delete(GLOBAL_INTEIRO); }
  const resultado = new Set([...nomes, ...membros.keys()]);
  resultado.globais = globais;
  // Nome que recebeu outro valor: qualquer membro pode ter mudado.
  resultado.profundidades = new Map([...membros, ...[...nomes].filter((x) => !membros.has(x)).map((x) => [x, TETO])]);
  return resultado;
}

/** Nomes importados com valor: nome local → { esp, nome exportado } ('default'; '*' para import em namespace). */
function importsDoArquivo(sf) {
  const importados = new Map();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause || st.importClause.isTypeOnly || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    const esp = st.moduleSpecifier.text;
    if (st.importClause.name) importados.set(st.importClause.name.text, { esp, nome: 'default' });
    const nb = st.importClause.namedBindings;
    if (nb && ts.isNamespaceImport(nb)) importados.set(nb.name.text, { esp, nome: '*' });
    if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if (!el.isTypeOnly) importados.set(el.name.text, { esp, nome: (el.propertyName ?? el.name).text });
  }
  return importados;
}

/** Rodada 9: nomes de valor que uma declaração import/export…from tira de um pacote ('*' = namespace inteiro). */
function nomesDePacote(st) {
  if (ts.isExportDeclaration(st)) {
    if (st.isTypeOnly) return [];
    if (st.exportClause && ts.isNamedExports(st.exportClause)) return st.exportClause.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text);
    return ['*'];
  }
  const ic = st.importClause;
  if (!ic || ic.isTypeOnly) return [];
  const out = [];
  if (ic.name) out.push('default');
  const nb = ic.namedBindings;
  if (nb && ts.isNamespaceImport(nb)) out.push('*');
  if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if (!el.isTypeOnly) out.push((el.propertyName ?? el.name).text);
  return out;
}

/** Rodada 9: `const z = require("x")`, `const { a: b } = require("x")` e `import z = require("x")` em qualquer ponto do
 *  arquivo: nome local → { esp, nome } ('*' para o módulo inteiro). */
function requiresDoArquivo(sf) {
  const out = new Map();
  const literal = (e) => {
    e = semEnvoltorio(e);
    return e && ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'require' && e.arguments[0] && ts.isStringLiteralLike(e.arguments[0]) ? e.arguments[0].text : null;
  };
  const visitar = (n) => {
    if (ts.isVariableDeclaration(n) && n.initializer) {
      const esp = literal(n.initializer);
      if (esp && ts.isIdentifier(n.name)) out.set(n.name.text, { esp, nome: '*' });
      else if (esp) for (const nome of nomesDoPadrao(n.name)) out.set(nome, { esp, nome: '*' });
    }
    if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && ts.isStringLiteralLike(n.moduleReference.expression)) out.set(n.name.text, { esp: n.moduleReference.expression.text, nome: '*' });
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return out;
}

/** Quantas declarações cada nome tem no escopo do módulo (fora de corpos de função): imports, variáveis (inclusive em
 *  blocos, laços, `catch` e desestruturação), funções com corpo, classes, enums e namespaces. */
function declaracoesDoModulo(sf) {
  const n = new Map();
  const somar = (nome) => n.set(nome, (n.get(nome) ?? 0) + 1);
  const ligar = (b) => {
    if (!b) return;
    if (ts.isIdentifier(b)) somar(b.text);
    else if (ts.isObjectBindingPattern(b) || ts.isArrayBindingPattern(b)) for (const el of b.elements) if (!ts.isOmittedExpression(el)) ligar(el.name);
  };
  const visitar = (x) => {
    if (ts.isVariableDeclaration(x)) ligar(x.name);
    else if (ts.isImportClause(x) && x.name && !x.isTypeOnly) somar(x.name.text);
    else if (ts.isNamespaceImport(x) || ts.isImportEqualsDeclaration(x)) somar(x.name.text);
    else if (ts.isImportSpecifier(x) && !x.isTypeOnly && !x.parent.parent.isTypeOnly) somar(x.name.text);
    else if ((ts.isFunctionDeclaration(x) && x.body) || ts.isClassDeclaration(x) || ts.isEnumDeclaration(x)) { if (x.name) somar(x.name.text); }
    else if (ts.isModuleDeclaration(x) && ts.isIdentifier(x.name)) somar(x.name.text);
    if (ts.isFunctionLike(x)) return;
    ts.forEachChild(x, visitar);
  };
  ts.forEachChild(sf, visitar);
  return n;
}

/**
 * Pureza local, por arquivo (rodadas 3 e 4, P2-R2-01 e P2-R3-01 do Astra). Um trecho é puro quando não tem `await` e TODA referência a
 * nome dentro dele resolve para algo puro — não só a raiz das chamadas, mas também aliases (`const f = gravar`),
 * callbacks por referência (`[1].forEach(gravar)`) e valores guardados em objetos ou arrays. Puro é: a lista pura (só o global), um
 * nome declarado na função que contém o trecho (parâmetro ou local, cujo valor vem de expressões também conferidas aqui),
 * ou uma declaração de nível de módulo do próprio arquivo, sem reatribuição, cujo valor é puro pela mesma regra. Origem
 * desconhecida (global fora da lista, classe, nome reatribuído, import de pacote ou de arquivo que não se resolve) é
 * impura. Um nome importado de arquivo LOCAL (`./x`, `../x`, `@/x`) é seguido até a declaração exportada naquele
 * arquivo e julgado lá pela mesma regra (com o resolvedor da árvore; sem ele, todo import é impuro). Lacunas declaradas:
 * método chamado sobre parâmetro é presumido puro; o escopo de bloco é a função inteira; import em namespace e
 * `export default` de expressão são seguidos só como impuros.
 */
function analisadorDePureza(sf, { arquivo = sf.fileName, resolvedor = null } = {}) {
  const importados = importsDoArquivo(sf);
  const locais = new Map();
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) { if (ts.isIdentifier(d.name) && d.initializer) locais.set(d.name.text, d.initializer); }
    else if (ts.isFunctionDeclaration(st) && st.name && st.body) locais.set(st.name.text, st);
    else if (ts.isClassDeclaration(st) && st.name) locais.set(st.name.text, st);
  }
  const reatribuidos = nomesReatribuidos(sf);
  const declaracoes = declaracoesDoModulo(sf);
  const memo = new Map();
  let primeiraFalha = null;
  const valorPuro = (n, escopo, visitando) => {
    let ok = true;
    const andar = (x, esc, emFuncao) => {
      if (!ok) return;
      const valor = expressaoDeValor(x);
      if (valor) { andar(valor, esc, emFuncao); return; }
      if (ts.isTypeNode(x) || ts.isInterfaceDeclaration(x) || ts.isTypeAliasDeclaration(x)) return;
      if (ts.isAwaitExpression(x) && !emFuncao) { ok = false; primeiraFalha ??= 'await'; return; }
      if (ts.isFunctionLike(x)) { esc = new Set([...esc, ...nomesDeclarados(x)]); emFuncao = true; }
      if (ts.isIdentifier(x) && ehReferencia(x) && !(esc.has(x.text) || puro(x.text, visitando))) { ok = false; primeiraFalha ??= x.text; return; }
      ts.forEachChild(x, (c) => andar(c, esc, emFuncao));
    };
    andar(n, escopo, false);
    return ok;
  };
  // Rodada 4 (P2-R3-01): o nome é resolvido pela declaração ANTES da lista pura (`import { gravar as Map }` não é o Map
  // global); nome declarado mais de uma vez no módulo (sombreado em bloco, sobrecarga de var) ou de forma não seguida
  // (enum, namespace, desestruturação, sem inicializador) é impuro; global da lista pura alterado em qualquer arquivo
  // da árvore (pelo resolvedor) também.
  function puro(nome, visitando = new Set()) {
    if (nome === LITERAL) return true;
    if (memo.has(nome)) return memo.get(nome);
    if (reatribuidos.has(nome) || visitando.has(nome)) return false;
    // Rodada 7: declaração deste arquivo alterada em outro arquivo (ou por alias de lá) não é pura nem aqui.
    if (resolvedor && resolvedor.alteradoNoArquivo && !importados.has(nome) && resolvedor.alteradoNoArquivo(arquivo, nome)) return false;
    const vezes = declaracoes.get(nome) ?? 0;
    let ok;
    if (vezes > 1) ok = false;
    else if (locais.has(nome)) {
      visitando.add(nome);
      ok = valorPuro(locais.get(nome), new Set(), visitando);
      visitando.delete(nome);
    } else if (importados.has(nome)) {
      const imp = importados.get(nome);
      ok = (IMPORTS_PUROS.has(`${imp.esp}#${imp.nome}`) && !(resolvedor && resolvedor.pacoteAlterado && resolvedor.pacoteAlterado(imp.esp, imp.nome))) || Boolean(resolvedor && resolvedor.exportPuro(arquivo, imp));
    }
    else if (vezes === 1) ok = false;
    else ok = PUROS.has(nome) && !(resolvedor && resolvedor.globalAlterado(nome));
    memo.set(nome, ok);
    return ok;
  }
  /** Uma chamada de nível de módulo é pura quando tudo o que ela referencia (função, argumentos, callbacks) é puro. */
  const chamadaPura = (c) => { primeiraFalha = null; return valorPuro(c, new Set(), new Set()); };
  /** Primeira referência que impediu a pureza na última chamada julgada (diagnóstico; não entra na chave). */
  const porque = () => primeiraFalha;
  return { puro, chamadaPura, valorPuro, porque };
}

const EXTENSOES_IMPORT = ['', '.ts', '.tsx', '.js', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js'];
/** Arquivo da árvore que um import local aponta (`./`, `../`, `@/`), ou null (pacote, ou arquivo que não existe). */
function resolverImport(nomes, de, esp) {
  let base;
  if (esp.startsWith('@/')) base = esp.slice(2);
  else if (esp.startsWith('./') || esp.startsWith('../')) base = path.posix.normalize(path.posix.join(path.posix.dirname(de), esp));
  else return null;
  const candidatos = [base, ...(/\.(m|c)?js$/.test(base) ? [base.replace(/\.(m|c)?js$/, '.ts'), base.replace(/\.(m|c)?js$/, '.tsx')] : [])];
  for (const b of candidatos) for (const e of EXTENSOES_IMPORT) if (nomes.has(b + e)) return b + e;
  return null;
}

/**
 * Especificadores que um arquivo carrega em tempo de execução: `import`, `export ... from`, `require('x')` e `import('x')`
 * literais. Fica de fora só o que o TypeScript apaga: `import type`/`export type` e, em arquivo TypeScript, o import
 * cujos nomes aparecem apenas em posição de tipo (sem efeito colateral: `import 'x'` sem nomes conta; em JavaScript
 * todo import de valor conta, usado ou não).
 */
function especificadoresDe(sf) {
  const deps = [];
  const usosDeValor = new Set();
  const marcarValor = (n) => {
    const valor = expressaoDeValor(n);
    if (valor) { marcarValor(valor); return; }
    if (ts.isTypeNode(n) || ts.isImportDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return;
    if (ts.isIdentifier(n) && ehReferencia(n)) usosDeValor.add(n.text);
    if (ts.isExportSpecifier(n) && !n.isTypeOnly && !n.parent.parent.isTypeOnly) usosDeValor.add((n.propertyName ?? n.name).text);
    if (ts.isExportAssignment(n) && ts.isIdentifier(n.expression)) usosDeValor.add(n.expression.text);
    ts.forEachChild(n, marcarValor);
  };
  marcarValor(sf);
  // Rodada 5 (P2-R4-03): em JavaScript o compilador não apaga import sem uso (o SWC emite o require); só em TypeScript
  // o import cujos nomes aparecem apenas como tipo (ou nem aparecem) some.
  const javascript = /\.(m|c)?jsx?$/.test(sf.fileName);
  const soTipo = (st) => {
    const ic = st.importClause;
    if (!ic) return false;
    if (ic.isTypeOnly) return true;
    if (javascript) return false;
    const nomes = [];
    if (ic.name) nomes.push(ic.name.text);
    const nb = ic.namedBindings;
    if (nb && ts.isNamespaceImport(nb)) nomes.push(nb.name.text);
    if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if (!el.isTypeOnly) nomes.push(el.name.text);
    return !nomes.some((x) => usosDeValor.has(x));
  };
  const visitar = (n) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && !soTipo(n)) deps.push(n.moduleSpecifier.text);
    if (ts.isExportDeclaration(n) && !n.isTypeOnly && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)
      && !(n.exportClause && ts.isNamedExports(n.exportClause) && n.exportClause.elements.every((e) => e.isTypeOnly))) deps.push(n.moduleSpecifier.text);
    if (ts.isCallExpression(n) && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])
      && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) deps.push(n.arguments[0].text);
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return deps;
}

/**
 * Pureza de nomes exportados por arquivos locais da árvore: `export const`/`export function`, `export { a as b }`,
 * reexportação (`export { a } from`, `export * from`) e `export default function`. Ciclo, nome não encontrado e qualquer
 * outra forma = impuro. `escopo` diz quais arquivos entram na busca de alterações de membros (padrão: todo código fora
 * dos testes; o inventário passa os arquivos que o web publicado carrega).
 */
function criarResolvedor(arvore, { escopo = (f) => EXTENSOES.test(f) && !FORA.test(f) } = {}) {
  const nomes = new Set(arvore.nomes);
  const analisadores = new Map();
  const memo = new Map();
  const emCurso = new Set();
  const analisador = (arq) => {
    if (!analisadores.has(arq)) {
      const sf = arvoreSintatica(arq, arvore.ler(arq));
      analisadores.set(arq, { sf, an: analisadorDePureza(sf, { arquivo: arq, resolvedor }) });
    }
    return analisadores.get(arq);
  };
  // Rodada 4 (P2-R3-01): valor exportado com membro alterado em QUALQUER arquivo do escopo, por
  // import nomeado, default ou namespace ('*' = todos os exports do arquivo), e global da lista pura alterado em
  // qualquer arquivo (`Map.prototype.get = …`, `globalThis.Map = …`) deixam de ser puros.
  // Rodada 5 (P2-R4-01): a alteração é registrada na ORIGEM do valor (arquivo + nome local da declaração), seguindo
  // reexportações (`export { x } from`, `export *`, `import { x }` + `export { x }`) e o nome da `export default
  // function f`; também no próprio arquivo que declara e altera. Origem não resolvida marca o arquivo inteiro ('#*'),
  // e o namespace alterado marca todo arquivo local que ele carrega ou reexporta. Escrita no global por `globalThis.Nome`
  // conta mesmo quando o arquivo tem um `Nome` próprio; chave dinâmica do global ('*') torna impuro todo global.
  let alterados = null;
  const globais = new Set();
  const exportado = ts.SyntaxKind.ExportKeyword;
  const temExport = (st) => ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === exportado);
  const ehDefault = (st) => ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
  /** Chaves `arquivo#nomeLocal` de onde vem o export `nome` de `arq` (vazio se não se resolve). */
  function origens(arq, nome, vistos = new Set()) {
    if (vistos.has(`${arq}#${nome}`)) return [];
    vistos.add(`${arq}#${nome}`);
    const { sf } = analisador(arq);
    const out = [];
    // Rodada 8 (P3-R7-01): o nome local é a origem NESTE arquivo, mesmo quando é import (`import { x } from` + `export { x }`).
    // A chave vira semente e o arquivo é reanalisado no laço de carregarAlteracoes, que segue o import como qualquer
    // alteração local: arquivo local (origens, com profundidade), namespace (marcarTudo) ou pacote (chave do pacote).
    // Até a r7 havia aqui um segundo caminho que seguia o import direto; ele não registrava o pacote (P3-R7-01) e, com a
    // semente, era redundante (I51) — ficou um só mecanismo.
    const doLocal = (l) => [`${arq}#${l}`];
    for (const st of sf.statements) {
      if (nome === 'default') {
        if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && temExport(st) && ehDefault(st)) out.push(st.name ? `${arq}#${st.name.text}` : `${arq}#default`);
        if (ts.isExportAssignment(st) && !st.isExportEquals) out.push(...(ts.isIdentifier(st.expression) ? doLocal(st.expression.text) : [`${arq}#default`]));
      } else if (temExport(st)) {
        if (ts.isVariableStatement(st) && st.declarationList.declarations.some((d) => nomesDoPadrao(d.name).includes(nome))) out.push(`${arq}#${nome}`);
        if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st) || ts.isModuleDeclaration(st)) && st.name?.text === nome) out.push(`${arq}#${nome}`);
      }
      if (ts.isExportDeclaration(st) && !st.isTypeOnly) {
        const esp = st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
        const alvo = esp && resolverImport(nomes, arq, esp);
        if (st.exportClause && ts.isNamedExports(st.exportClause)) {
          for (const el of st.exportClause.elements) {
            if (el.name.text !== nome) continue;
            const l = (el.propertyName ?? el.name).text;
            if (alvo) out.push(...origens(alvo, l, vistos)); else if (esp) out.push(chavePacote(esp, l)); else out.push(...doLocal(l));
          }
        } else if (st.exportClause && ts.isNamespaceExport(st.exportClause)) {
          if (st.exportClause.name.text === nome) out.push(alvo ? `${alvo}#*` : chavePacote(esp, '*'));
        } else if (alvo) out.push(...origens(alvo, nome, vistos));
        else if (esp) out.push(chavePacote(esp, nome));
        // Rodada 10 (P2-R9-03): reexportação de PACOTE (`export { a } from`, `export * from`, `export * as`) volta a dar a
        // chave do pacote como origem. A r9 a tirava contando com a origem vazia → marcarTudo, mas a UNIÃO com outro caminho
        // (`export { z } from "zod"` + `export * from "./b"`) não fica vazia e o pacote se perdia. Todas as origens de todos
        // os caminhos entram (sem precedência: conservador).
      }
    }
    return out;
  }
  /** Namespace alterado: o arquivo e tudo o que ele carrega ou reexporta localmente; rodada 9 (P2-R8-03): também os
   *  valores de PACOTE que ele importa ou reexporta (o nome importado; o namespace inteiro em `export *`, `export * as`,
   *  `import * as`, `require` e default de pacote sem nome). */
  function marcarTudo(arq, vistos = new Set()) {
    if (vistos.has(arq)) return;
    vistos.add(arq);
    alterados.add(`${arq}#*`);
    const { sf } = analisador(arq);
    for (const st of sf.statements) {
      if ((ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        const esp = st.moduleSpecifier.text;
        const alvo = resolverImport(nomes, arq, esp);
        if (alvo) marcarTudo(alvo, vistos);
        else for (const n of nomesDePacote(st)) alterados.add(chavePacote(esp, n));
      }
    }
    for (const [, imp] of requiresDoArquivo(sf)) {
      const alvo = resolverImport(nomes, arq, imp.esp);
      if (alvo) marcarTudo(alvo, vistos); else alterados.add(chavePacote(imp.esp, imp.nome));
    }
  }
  function carregarAlteracoes() {
    if (alterados) return;
    alterados = new Set();
    // Rodada 7: a alteração feita num arquivo sobre um valor importado vira SEMENTE (nome → profundidade) no arquivo de
    // origem, que é reanalisado com ela até o ponto fixo: os aliases de lá (`export const z = [x]`) levam a alteração à raiz.
    const sementes = new Map();
    const semear = (chave, prof) => {
      const i = chave.lastIndexOf('#');
      const arq = chave.slice(0, i), nome = chave.slice(i + 1);
      if (!sementes.has(arq)) sementes.set(arq, new Map());
      const m = sementes.get(arq);
      if ((m.get(nome) ?? 0) >= prof) return false;
      m.set(nome, prof);
      pendentes.add(arq);
      return true;
    };
    const pendentes = new Set(arvore.nomes.filter((f) => EXTENSOES.test(f) && escopo(f)));
    while (pendentes.size) {
      const [f] = pendentes;
      pendentes.delete(f);
      const { sf } = analisador(f);
      // Rodada 9: `const z = require("pacote")` e `import z = require(…)` contam como import (namespace ou nome).
      const imps = new Map([...requiresDoArquivo(sf), ...importsDoArquivo(sf)]);
      const decl = declaracoesDoModulo(sf);
      const mudados = nomesReatribuidos(sf, sementes.get(f));
      for (const g of mudados.globais) globais.add(g);
      for (const nome of mudados) {
        const imp = imps.get(nome);
        const alvo = imp && resolverImport(nomes, f, imp.esp);
        // Rodada 8: valor de pacote alterado (`z.string.a = …`, também por alias ou pelo namespace) torna impuro o mesmo
        // import em todo arquivo (a lista pura de imports deixa de valer para ele).
        if (imp && !alvo) alterados.add(chavePacote(imp.esp, imp.nome));
        else if (alvo && imp.nome === '*') marcarTudo(alvo);
        else if (alvo) {
          alterados.add(`${alvo}#${imp.nome}`);
          const de = origens(alvo, imp.nome);
          // Rodada 6 (P2-R5-04): origem que é um namespace inteiro (`export * as ns`) ou não resolvida invalida o arquivo e
          // tudo o que ele carrega ou reexporta. Rodada 10 (P2-R9-03): origem de PACOTE é a própria chave alterada.
          if (!de.length) marcarTudo(alvo);
          for (const k of de) {
            if (k.startsWith('pacote:')) alterados.add(k);
            else if (k.endsWith('#*')) marcarTudo(k.slice(0, -2));
            else { alterados.add(k); semear(k, mudados.profundidades.get(nome) ?? PROF_DESCONHECIDA); }
          }
        } else if (!imp && decl.has(nome)) alterados.add(`${f}#${nome}`);
        else if (!imp) globais.add(nome);
      }
    }
  }
  const globalAlterado = (nome) => { carregarAlteracoes(); return globais.has(nome) || globais.has('*'); };
  /** Rodada 7: nome local do arquivo alterado em qualquer arquivo do escopo (inclusive por alias de lá). */
  /** Rodada 8: import de pacote alterado em algum arquivo do escopo (pelo nome ou pelo namespace inteiro). */
  const pacoteAlterado = (esp, nome) => { carregarAlteracoes(); return alterados.has(chavePacote(esp, nome)) || alterados.has(chavePacote(esp, '*')); };
  const alteradoNoArquivo = (arq, nome) => { carregarAlteracoes(); return alterados.has(`${arq}#${nome}`) || alterados.has(`${arq}#*`); };
  /** true/false se o arquivo exporta `nome`; undefined se não exporta. */
  function noArquivo(arq, nome) {
    carregarAlteracoes();
    if (alterados.has(`${arq}#${nome}`) || alterados.has(`${arq}#*`)) return false;
    const { sf, an } = analisador(arq);
    // Nome local do próprio arquivo: puro só se a origem não foi alterada em outro arquivo.
    const local = (l) => !alterados.has(`${arq}#${l}`) && an.puro(l);
    for (const st of sf.statements) {
      if (nome === 'default' && ts.isFunctionDeclaration(st) && temExport(st) && ehDefault(st)) {
        if (!st.body) return false;
        return st.name ? local(st.name.text) : an.valorPuro(st, new Set(), new Set());
      }
      if (nome !== 'default' && temExport(st)) {
        if (ts.isVariableStatement(st) && st.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === nome)) return local(nome);
        if (ts.isFunctionDeclaration(st) && st.name?.text === nome) return local(nome);
        if (ts.isClassDeclaration(st) && st.name?.text === nome) return local(nome);
        if (ts.isEnumDeclaration(st) && st.name?.text === nome) return false;
      }
      if (ts.isExportDeclaration(st) && !st.isTypeOnly) {
        const esp = st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
        if (st.exportClause && ts.isNamedExports(st.exportClause)) {
          const el = st.exportClause.elements.find((e) => e.name.text === nome);
          if (el) { const l = (el.propertyName ?? el.name).text; return esp ? exportPuro(arq, { esp, nome: l }) : local(l); }
        } else if (!st.exportClause && esp) {
          const alvo = resolverImport(nomes, arq, esp);
          if (alvo && !emCurso.has(`${alvo}#*${nome}`)) {
            emCurso.add(`${alvo}#*${nome}`);
            try { const r = noArquivo(alvo, nome); if (r !== undefined) return r; } finally { emCurso.delete(`${alvo}#*${nome}`); }
          }
        }
      }
    }
    return undefined;
  }
  function exportPuro(de, { esp, nome }) {
    const alvo = resolverImport(nomes, de, esp);
    if (!alvo) return false;
    const chave = `${alvo}#${nome}`;
    if (memo.has(chave)) return memo.get(chave);
    if (emCurso.has(chave)) return false;
    emCurso.add(chave);
    let ok;
    try { ok = noArquivo(alvo, nome) === true; } finally { emCurso.delete(chave); }
    memo.set(chave, ok);
    return ok;
  }
  const resolvedor = { exportPuro, globalAlterado, alteradoNoArquivo, pacoteAlterado };
  return resolvedor;
}

/** Ocorrências de um arquivo de código (exportado para os testes sem árvore). */
function varrerCodigo(arquivo, texto, resolvedor = null) {
  const achados = [];
  const linhas = texto.split(/\r?\n/);
  const sf = arvoreSintatica(arquivo, texto);
  const linhaDe = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line;
  const textoDaLinha = (n) => normalizar(linhas[linhaDe(n)] ?? '');
  const anotar = (padrao, n, t) => achados.push({ padrao, linha: linhaDe(n) + 1, texto: t ?? textoDaLinha(n) });
  if (RAIZ_ARQUIVOS.test(arquivo)) achados.push({ padrao: 'arquivo-raiz', linha: 1, texto: arquivo });

  // Nomes ligados a `after` e a namespaces de import (para `ns.after`).
  const aliasesApos = new Set(), namespaces = new Set();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue;
    const ic = st.importClause;
    if (ic.name) namespaces.add(ic.name.text);
    const nb = ic.namedBindings;
    if (nb && ts.isNamespaceImport(nb)) namespaces.add(nb.name.text);
    if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if (APOS.has((el.propertyName ?? el.name).text)) aliasesApos.add(el.name.text);
  }

  const declaraNome = (n) => {
    const p = n.parent;
    return (p && (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)))
      || (p && ts.isPropertyAssignment(p) && p.name === n)
      || (p && (ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodSignature(p)) && p.name === n);
  };
  const visitar = (n) => {
    // Posições só de tipo (`ReturnType<typeof setTimeout>`) não executam nada; `extends X` de classe é valor.
    const valor = expressaoDeValor(n);
    if (valor) { visitar(valor); return; }
    if (ts.isTypeNode(n)) return;
    if (ts.isIdentifier(n)) {
      if (TEMPORIZADORES.has(n.text) && !declaraNome(n)) anotar(n.text, n);
      else if (aliasesApos.has(n.text) && !declaraNome(n)) anotar('after', n);
      else if ((n.text === 'eval' || n.text === 'Function') && !declaraNome(n) && n.parent && (ts.isCallExpression(n.parent) || ts.isNewExpression(n.parent)) && n.parent.expression === n) anotar('dinamico', n);
    } else if (ts.isPropertyAccessExpression(n) && APOS.has(n.name.text) && ts.isIdentifier(n.expression) && namespaces.has(n.expression.text)) {
      anotar('after', n);
    } else if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && TEMPORIZADORES.has(n.argumentExpression.text)) {
      anotar(n.argumentExpression.text, n);
    } else if (ts.isNewExpression(n) && raizDe(n.expression) === 'Worker') {
      anotar('Worker', n);
    } else if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && MODULOS_SENSIVEIS.test(n.moduleSpecifier.text)) {
      anotar('modulo-sensivel', n);
    } else if (ts.isCallExpression(n) && n.arguments.length && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) {
      const a = n.arguments[0];
      if (!ts.isStringLiteralLike(a)) anotar('dinamico', n);
      else if (MODULOS_SENSIVEIS.test(a.text)) anotar('modulo-sensivel', n);
    } else if ((ts.isFunctionDeclaration(n) && n.name?.text === 'register' && ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
      || (ts.isVariableStatement(n) && ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) && n.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === 'register'))) {
      anotar('register', n);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);

  // Execução no nível do módulo. Só a chamada impura mais externa é anotada: a pureza dela confere tudo o que há dentro
  // (inclusive as chamadas internas), e o sha da chave cobre o texto inteiro.
  // Namespace com corpo é emitido como IIFE e roda ao importar (rodada 4, P2-R3-01); só o ambiente (`declare`, módulo
  // por texto, arquivo .d.ts) fica de fora.
  const ambiente = (st) => sf.isDeclarationFile || ts.isStringLiteral(st.name) || Boolean(ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword));
  const { chamadaPura, porque } = analisadorDePureza(sf, { arquivo, resolvedor });
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) || ts.isImportEqualsDeclaration(st) || ts.isExportDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isInterfaceDeclaration(st)
      || ts.isFunctionDeclaration(st) || (ts.isModuleDeclaration(st) && ambiente(st))) continue;
    chamadasImediatas(st, (c) => {
      if (chamadaPura(c)) return;
      const t = normalizar(c.getText(sf));
      anotar('execucao-modulo', c, `${t.slice(0, 100)}|${sha12(t)}`);
      achados[achados.length - 1].porque = porque();
      return false;
    });
  }

  linhas.forEach((l, i) => { if (/x-kidmais-worker-secret/.test(l)) achados.push({ padrao: 'worker-secret', linha: i + 1, texto: normalizar(l) }); });
  if (/^app\/.*webhook.*\/route\.(ts|js)$/.test(arquivo)) achados.push({ padrao: 'rota-webhook', linha: 1, texto: arquivo });
  achados.sort((a, b) => a.linha - b.linha);
  return achados.map((a) => ({ ...a, arquivo }));
}

function varrerPackage(texto) {
  const p = JSON.parse(texto);
  return Object.entries(p.scripts ?? {}).filter(([k]) => GANCHO_NPM.test(k) || ['start', 'build', 'install', 'prepare'].includes(k))
    .map(([k, v]) => ({ padrao: 'npm-script', arquivo: 'package.json', linha: 0, texto: `${k} = ${normalizar(v)}` }));
}

const LINHA_RENDER = /^\s*-?\s*(buildCommand|startCommand|preDeployCommand|schedule|type):/;
function varrerRender(texto) {
  return texto.split(/\r?\n/).map((l, i) => ({ l, i })).filter(({ l }) => LINHA_RENDER.test(l))
    .map(({ l, i }) => ({ padrao: 'render-yaml', arquivo: 'render.yaml', linha: i + 1, texto: normalizar(l.replace(/^\s*-\s*/, '')) }));
}

/** Arquivos executados pelos comandos do render.yaml (via `node X` e `npm run`/`npm start`) e suas dependências locais. */
function arquivosDeInicializacao(arvore) {
  const nomes = new Set(arvore.nomes);
  const scripts = nomes.has('package.json') ? JSON.parse(arvore.ler('package.json')).scripts ?? {} : {};
  const comandos = nomes.has('render.yaml') ? arvore.ler('render.yaml').split(/\r?\n/)
    .map((l) => /^\s*-?\s*(buildCommand|startCommand|preDeployCommand):\s*(.+)$/.exec(l)?.[2]).filter(Boolean) : [];
  const arquivos = new Set(), vistos = new Set();
  const comando = (c) => {
    for (const parte of c.split(/&&|\|\||;|\|/).map((x) => x.trim().split(/\s+/))) {
      if (parte[0] === 'node' && parte[1]) arquivos.add(path.posix.normalize(parte.find((x, i) => i > 0 && !x.startsWith('-')) ?? ''));
      const s = parte[0] === 'npm' ? (parte[1] === 'run' ? parte[2] : ['start', 'test'].includes(parte[1]) ? parte[1] : null) : null;
      if (s && scripts[s] && !vistos.has(s)) { vistos.add(s); comando(scripts[s]); }
    }
  };
  comandos.forEach(comando);
  // Dependências locais (relativas) de cada arquivo.
  const fila = [...arquivos].filter((f) => nomes.has(f));
  const fechados = new Set();
  while (fila.length) {
    const f = fila.shift();
    if (fechados.has(f)) continue;
    fechados.add(f);
    for (const d of especificadoresDe(arvoreSintatica(f, arvore.ler(f)))) {
      const alvo = resolverImport(nomes, f, d);
      if (alvo) fila.push(alvo);
    }
  }
  return [...fechados].sort();
}
const DRIVER_DE_BANCO = /^(pg|pg-.+|postgres|@neondatabase\/.+|@vercel\/postgres)$/;
/** `'use client'` em qualquer posição do prólogo de diretivas (como o Next: build/analysis/get-page-static-info.js),
 *  não só na primeira (rodada 4, P2-R3-02). */
function ehCliente(sf) {
  for (const st of sf.statements) {
    if (!ts.isExpressionStatement(st) || !ts.isStringLiteral(st.expression)) return false;
    if (st.expression.text === 'use client') return true;
  }
  return false;
}
/**
 * Módulos `'use client'` (em app/, lib/, components/...) cujo fechamento de imports locais carrega um driver de banco. O
 * código de cliente roda no navegador (e, na renderização no servidor, sem acesso a nada além do próprio fechamento):
 * a classificação NAVEGADOR dos temporizadores desses módulos vale só enquanto esta guarda não acusa nada. Ocorrência
 * aqui é sempre NOVA até revisão.
 */
function clientesQueAlcancamBanco(arvore) {
  const nomes = new Set(arvore.nomes);
  const deps = new Map();
  const depsDe = (f) => {
    if (!deps.has(f)) {
      const esp = especificadoresDe(arvoreSintatica(f, arvore.ler(f)));
      deps.set(f, { banco: esp.some((e) => DRIVER_DE_BANCO.test(e)), locais: esp.map((e) => resolverImport(nomes, f, e)).filter(Boolean) });
    }
    return deps.get(f);
  };
  const achados = [];
  for (const cliente of arvore.nomes.filter(relevante).sort()) {
    if (!ehCliente(arvoreSintatica(cliente, arvore.ler(cliente)))) continue;
    const vistos = new Set([cliente]), fila = [cliente];
    while (fila.length) {
      const atual = fila.shift();
      const d = depsDe(atual);
      if (d.banco) { achados.push({ padrao: 'cliente-alcanca-banco', arquivo: cliente, linha: 1, texto: `${cliente} -> ${atual}` }); break; }
      for (const prox of d.locais) if (!vistos.has(prox)) { vistos.add(prox); fila.push(prox); }
    }
  }
  return achados;
}

function varrerInicializacao(arvore) {
  return arquivosDeInicializacao(arvore).map((f) => ({ padrao: 'arquivo-inicializacao', arquivo: f, linha: 0, texto: `${f}|${sha12(arvore.ler(f))}` }));
}

/** Chave estável: não depende do número da linha; repetições no mesmo arquivo recebem #2, #3... */
function comChaves(achados) {
  const vistos = new Map();
  return achados.map((a) => {
    const base = `${a.padrao}|${a.arquivo}|${a.texto}`;
    const n = (vistos.get(base) ?? 0) + 1;
    vistos.set(base, n);
    return { ...a, chave: n === 1 ? base : `${base}#${n}` };
  });
}

/** Inventário de uma árvore: a de trabalho, a de um commit (`ref`) ou uma dada (`arvore`: { nomes, ler }, para testes). */
function inventariar({ ref, arvore: dada } = {}) {
  const arvore = dada ?? lerArvore(ref);
  const achados = [];
  const textos = new Map();
  const lerUmaVez = (f) => { if (!textos.has(f)) textos.set(f, arvore.ler(f)); return textos.get(f); };
  // Alterações de membros contam nos arquivos que o web publicado carrega: os do inventário e os da inicialização.
  const inicializacao = new Set(arquivosDeInicializacao({ nomes: arvore.nomes, ler: lerUmaVez }));
  const resolvedor = criarResolvedor({ nomes: arvore.nomes, ler: lerUmaVez }, { escopo: (f) => relevante(f) || inicializacao.has(f) });
  for (const f of arvore.nomes.filter(relevante).sort()) achados.push(...varrerCodigo(f, lerUmaVez(f), resolvedor));
  achados.push(...clientesQueAlcancamBanco({ nomes: arvore.nomes, ler: lerUmaVez }));
  if (arvore.nomes.includes('package.json')) achados.push(...varrerPackage(arvore.ler('package.json')));
  if (arvore.nomes.includes('render.yaml')) achados.push(...varrerRender(arvore.ler('render.yaml')));
  achados.push(...varrerInicializacao({ nomes: arvore.nomes, ler: lerUmaVez }));
  return comChaves(achados);
}

function lerClassificacao(arquivo = CLASSIFICACAO) {
  const c = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  if (!c || typeof c.classes !== 'object' || typeof c.ocorrencias !== 'object') throw new Error('CLASSIFICACAO_INVALIDA');
  for (const [chave, v] of Object.entries(c.ocorrencias)) {
    if (!c.classes[v?.classe]) throw new Error(`CLASSE_DESCONHECIDA ${chave}`);
    if (typeof v.motivo !== 'string' || v.motivo.trim().length < 8) throw new Error(`MOTIVO_AUSENTE ${chave}`);
  }
  return c;
}

function comparar(achados, classificacao) {
  const chaves = new Set(achados.map((a) => a.chave));
  const novas = achados.filter((a) => !classificacao.ocorrencias[a.chave]);
  const ausentes = Object.keys(classificacao.ocorrencias).filter((k) => !chaves.has(k));
  const porClasse = {};
  for (const a of achados) {
    const c = classificacao.ocorrencias[a.chave]?.classe ?? 'NOVA';
    porClasse[c] = (porClasse[c] ?? 0) + 1;
  }
  return { resultado: novas.length ? 'NOVAS_SEM_CLASSIFICACAO' : 'CLASSIFICADO', total: achados.length, porClasse, novas, ausentes };
}

function principal(argv) {
  let ref;
  if (argv.length === 2 && argv[0] === '--ref') ref = argv[1];
  else if (argv.length !== 0) throw new Error('ARGUMENTOS_RECUSADOS');
  const r = comparar(inventariar({ ref }), lerClassificacao());
  return { codigo: r.novas.length ? 1 : 0, saida: { ref: ref ?? 'arvore-de-trabalho', ...r } };
}

if (require.main === module) {
  try {
    const { codigo, saida } = principal(process.argv.slice(2));
    (codigo === 0 ? console.log : console.error)(JSON.stringify(saida, null, 1));
    process.exitCode = codigo;
  } catch (e) {
    console.error(`RECUSADO ${e.message}`);
    process.exitCode = 1;
  }
}

module.exports = { TEMPORIZADORES, PUROS, relevante, varrerCodigo, resolverImport, criarResolvedor, especificadoresDe, clientesQueAlcancamBanco, varrerPackage, varrerRender, arquivosDeInicializacao, varrerInicializacao, comChaves, inventariar,
  lerClassificacao, comparar, principal, CLASSIFICACAO, nomesReatribuidos, declaracoesDoModulo, ehCliente };
