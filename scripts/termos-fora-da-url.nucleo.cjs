/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';
// Núcleo da trava "termos fora da URL": análise com tipos, somente leitura, sem emit e sem diagnóstico completo.
// Regra do produto: dado pessoal não vai em URL. A trava é barreira de regressão, não prova da regra.
// Quem a executa é scripts/termos-fora-da-url.test.cjs, passo próprio do CI. O gerador é manual: quem muda código com exceção
// roda scripts/termos-fora-da-url.gerar.cjs à mão e revisa o diff da política; o teste nunca atualiza marca.
//
// Limites declarados, além dos da política:
// - sem análise de fluxo: onSubmit sem preventDefault, new URL(request.url) usado em redirect;
// - fora do tipo: receptor any ou de tipo não reconhecido, como Pick<URLSearchParams, 'toString'>, e bibliotecas indiretas;
//   construtor resolvido pelo tipo do resultado cobre new URLSearchParams, alias (const P = URLSearchParams) e
//   new globalThis.URLSearchParams, mas não construtor anotado como any;
// - fora do texto: URL montada só de variáveis e chave= em início de texto sem ?;
// - variável construída e depois reatribuída segue como construída;
// - dependências até dois níveis, chamadores só um nível, função chamada dentro do trecho não entra na marca;
// - chave permitida não prova o valor;
// - a marca é identidade de texto, com símbolo só em helper, hook e fetch.
const path = require('node:path'), fs = require('node:fs'), crypto = require('node:crypto');
const ts = require('typescript');
const raiz = path.resolve(__dirname, '..').split(path.sep).join('/');
const foraDoProjeto = (arquivo) => { const n = arquivo.split(path.sep).join('/'); return !n.startsWith(`${raiz}/`) || n.startsWith(`${raiz}/node_modules/`); };

function fontes(dir, saida = []) {
  for (const n of fs.readdirSync(dir, { withFileTypes: true })) {
    if (n.name === 'node_modules' || n.name.startsWith('.next')) continue;
    const c = path.join(dir, n.name);
    if (n.isDirectory()) fontes(c, saida);
    else if (/\.(ts|tsx)$/.test(n.name) && !/\.test\.tsx?$/.test(n.name) && !/\.fixture\.ts$/.test(n.name) && !n.name.endsWith('.d.ts')) saida.push(c.split(path.sep).join('/'));
  }
  return saida;
}
const raizes = () => [...fontes(`${raiz}/app`), ...fontes(`${raiz}/components`), ...fontes(`${raiz}/lib`), `${raiz}/proxy.ts`];
const opcoes = {
  target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX, strict: true, noEmit: true, skipLibCheck: true, esModuleInterop: true, allowJs: false,
  resolveJsonModule: true, isolatedModules: true, allowImportingTsExtensions: true,
  lib: ['lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.esnext.d.ts'],
  baseUrl: raiz, paths: { '@/*': ['./*'] }, types: [],
};

const RECEPTORES = new Set(['URLSearchParams', 'ReadonlyURLSearchParams']);
const LEITURA = new Set(['get', 'getAll', 'has']);
const ESCRITA = new Set(['set', 'append']);
const METODOS = new Set([...LEITURA, ...ESCRITA, 'delete', 'sort', 'toString', 'forEach', 'entries', 'keys', 'values']);
const limpo = (t) => t.replace(/\s+/g, ' ').trim();
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);
// `%71=` é a mesma chave que `q=`: compara decodificada. Se não decodifica ou não vira nome de chave, não é chave.
const chaveLiteral = (bruta) => { try { const k = decodeURIComponent(bruta); return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(k) ? k : null; } catch { return null; } };
const impressora = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
// Texto canônico: sem comentários e sem depender da formatação. É o que entra na assinatura.
const imp = (n) => limpo(impressora.printNode(ts.EmitHint.Unspecified, n, n.getSourceFile()));
const relativo = (f) => f.split(path.sep).join('/').replace(`${raiz}/`, '');

function nomeTipo(t) {
  for (const x of t.isUnion() ? t.types : [t]) {
    const s = x.getSymbol() ?? x.aliasSymbol;
    if (s && RECEPTORES.has(s.getName())) return s.getName();
    for (const b of (x.getBaseTypes?.() ?? [])) { const sb = b.getSymbol(); if (sb && RECEPTORES.has(sb.getName())) return sb.getName(); }
  }
  return null;
}

function analisar(programa, construtoresFechados = []) {
  const checker = programa.getTypeChecker();
  const ehSP = (n) => !!nomeTipo(checker.getTypeAtLocation(n));
  // Pelo tipo do resultado: vale para o nome direto, para alias e para globalThis.URLSearchParams.
  const ehConstrutorSP = (n) => ts.isNewExpression(n) && ehSP(n);
  const metodoDeSP = (pa) => !!checker.getSymbolAtLocation(pa.name)?.declarations?.some((d) => {
    const p = d.parent;
    return p && (ts.isInterfaceDeclaration(p) || ts.isClassDeclaration(p)) && p.name && RECEPTORES.has(p.name.text);
  });
  const chavesDoArg = (arg) => {
    if (ts.isStringLiteralLike(arg)) return { chaves: [arg.text] };
    const t = checker.getTypeAtLocation(arg), tipos = t.isUnion() ? t.types : [t];
    if (tipos.every((x) => x.isStringLiteral())) return { chaves: tipos.map((x) => x.value) };
    return {};
  };
  const resolver = (s) => (s && (s.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(s) : s);
  const declDe = (id) => {
    const s = resolver(ts.isShorthandPropertyAssignment(id.parent) ? checker.getShorthandAssignmentValueSymbol(id.parent) : checker.getSymbolAtLocation(id));
    return s?.valueDeclaration ?? s?.declarations?.[0];
  };
  const ehNomeDePropriedade = (m) => (ts.isPropertyAccessExpression(m.parent) && m.parent.name === m) || (ts.isPropertyAssignment(m.parent) && m.parent.name === m);
  const moduloDe = (d) => { const l = d.parent; return !!l && ts.isVariableDeclarationList(l) && ts.isVariableStatement(l.parent) && ts.isSourceFile(l.parent.parent); };
  const semFuncao = (d) => ts.isVariableDeclaration(d) && !!d.initializer && !ts.isFunctionLike(d.initializer);
  // Dependências: constantes de módulo citadas no trecho, inclusive importadas. Mudar a lista muda a assinatura.
  const depsDeModulo = (no, saida) => {
    const v = (m) => {
      if (ts.isIdentifier(m) && !ehNomeDePropriedade(m)) {
        const d = declDe(m);
        if (d && semFuncao(d) && moduloDe(d)) saida.add(imp(d));
        else if (d && ts.isVariableDeclaration(d) && d.parent?.parent && ts.isForOfStatement(d.parent.parent)) { saida.add(imp(d.parent.parent.expression)); depsDeModulo(d.parent.parent.expression, saida); }
      }
      ts.forEachChild(m, v);
    };
    v(no);
  };
  // Origem do receptor: declaração das variáveis e dos parâmetros que formam a expressão, até dois níveis.
  const depsDoReceptor = (expr, saida, nivel = 0) => {
    const v = (m) => {
      if (ts.isIdentifier(m) && !ehNomeDePropriedade(m)) {
        const d = declDe(m);
        if (d && ts.isParameter(d)) saida.add(imp(d));
        else if (d && semFuncao(d)) { saida.add(imp(d)); if (nivel < 2) depsDoReceptor(d.initializer, saida, nivel + 1); }
      }
      ts.forEachChild(m, v);
    };
    v(expr);
  };
  // Origem de uma chave calculada: laço, callback ou parâmetro. Parâmetro de função nomeada traz os chamadores à assinatura.
  const depsDaChave = (arg, saida, alvos) => {
    if (!arg) return;
    if (!ts.isIdentifier(arg)) { depsDeModulo(arg, saida); return; }
    const d = declDe(arg);
    if (!d) return;
    if (ts.isVariableDeclaration(d) && d.parent?.parent && ts.isForOfStatement(d.parent.parent)) { const e = d.parent.parent.expression; saida.add(imp(e)); depsDeModulo(e, saida); depsDoReceptor(e, saida); return; }
    if (ts.isVariableDeclaration(d)) { saida.add(imp(d)); if (d.initializer) depsDeModulo(d.initializer, saida); return; }
    if (ts.isParameter(d)) {
      const f = d.parent;
      if (ts.isArrowFunction(f) || ts.isFunctionExpression(f)) {
        if (ts.isCallExpression(f.parent)) {
          saida.add(imp(f.parent)); depsDeModulo(f.parent, saida);
          // useCallback e afins: quem decide a chave é quem chama a variável que recebe a função embrulhada.
          if (ts.isVariableDeclaration(f.parent.parent) && ts.isIdentifier(f.parent.parent.name)) alvos.push(resolver(checker.getSymbolAtLocation(f.parent.parent.name)));
        }
        else if (ts.isVariableDeclaration(f.parent) && ts.isIdentifier(f.parent.name)) alvos.push(resolver(checker.getSymbolAtLocation(f.parent.name)));
      } else if ((ts.isFunctionDeclaration(f) || ts.isMethodDeclaration(f)) && f.name) alvos.push(resolver(checker.getSymbolAtLocation(f.name)));
    }
  };
  const ehFetch = (call) => {
    const sinais = checker.getTypeAtLocation(call.expression).getCallSignatures();
    return sinais.length > 0 && sinais.every((s) => s.declaration?.name?.getText() === 'fetch' && s.declaration.getSourceFile().isDeclarationFile && foraDoProjeto(s.declaration.getSourceFile().fileName));
  };
  const nomeChamado = (call) => resolver(checker.getSymbolAtLocation(call.expression))?.getName();
  const ehUseSearchParams = (call) => ts.isCallExpression(call) && nomeChamado(call) === 'useSearchParams';
  const fechado = (call) => {
    const s = resolver(checker.getSymbolAtLocation(call.expression)), d = s?.valueDeclaration;
    if (!d || !ts.isFunctionDeclaration(d) || !ts.isSourceFile(d.parent) || !d.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return false;
    return construtoresFechados.some((h) => h.nome === s.getName() && h.arq === relativo(d.getSourceFile().fileName));
  };
  const desembrulhar = (e) => { while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression; return e; };
  // De onde vem um URLSearchParams. CONSTRUIDO tem as chaves vigiadas; VINCULADO usa o mecanismo de cópia; ABERTO exige olhar todo uso.
  const origemReceptor = (e0, nivel = 0) => {
    const e = desembrulhar(e0);
    if (nivel > 4) return 'ABERTO';
    if (ts.isNewExpression(e)) {
      const a = e.arguments?.[0];
      if (!a) return 'CONSTRUIDO';
      const t = checker.getTypeAtLocation(a);
      return (t.flags & ts.TypeFlags.StringLike) !== 0 || nomeTipo(t) || (t.isUnion() && t.types.every((x) => (x.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0)) ? 'VINCULADO' : 'CONSTRUIDO';
    }
    if (ts.isPropertyAccessExpression(e)) return e.name.text === 'searchParams' ? 'VINCULADO' : 'ABERTO';
    if (ts.isCallExpression(e)) return ehUseSearchParams(e) ? 'VINCULADO_CHAMADA' : fechado(e) ? 'CONSTRUIDO' : 'ABERTO';
    if (ts.isIdentifier(e)) {
      const d = declDe(e);
      if (!d) return 'ABERTO';
      if (ts.isVariableDeclaration(d) && ts.isIdentifier(d.name)) {
        if (!d.initializer) return 'CONSTRUIDO';
        const o = origemReceptor(d.initializer, nivel + 1);
        return o === 'VINCULADO_CHAMADA' ? 'VINCULADO' : o;
      }
      if (ts.isBindingElement(d) && (d.propertyName ?? d.name).getText() === 'searchParams') return 'VINCULADO';
      return 'ABERTO';
    }
    return 'ABERTO';
  };
  const ocorrencias = [], pendentes = [];
  for (const sf of programa.getSourceFiles()) {
    const nome = sf.fileName.split(path.sep).join('/');
    if (foraDoProjeto(nome) || sf.isDeclarationFile) continue;
    const arq = nome.slice(raiz.length + 1);
    if (/\.test\.tsx?$/.test(arq) || /\.fixture\.ts$/.test(arq)) continue;
    const texto = (n) => limpo(n.getText(sf));
    const escopoDe = (n) => {
      for (let p = n.parent; p; p = p.parent) {
        if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return p.name.getText(sf);
        if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && ts.isVariableDeclaration(p.parent) && ts.isIdentifier(p.parent.name)) return p.parent.name.getText(sf);
      }
      return '<modulo>';
    };
    const noFrase = (n) => { for (let p = n; p; p = p.parent) { if (ts.isSourceFile(p)) return n; if (ts.isStatement(p) || ts.isJsxAttribute(p) || ts.isJsxExpression(p)) return p; } return n; };
    // Trecho de uma chave em texto: a expressão de URL inteira, com as partes concatenadas ou interpoladas.
    const noTexto = (n) => {
      let a = n;
      for (let p = n.parent; p; a = p, p = p.parent) {
        if (ts.isTemplateSpan(p) || ts.isTemplateExpression(p) || ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p)) continue;
        if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.PlusToken) continue;
        break;
      }
      return a;
    };
    // add registra a ocorrência; a assinatura é calculada no fim, depois de achar os chamadores.
    const add = (n, op, extra = {}, id = {}) => {
      const escopo = escopoDe(n);
      const noTrecho = id.trecho ?? noFrase(n);
      const deps = new Set(), alvos = [];
      depsDeModulo(noTrecho, deps);
      if (id.receptor) depsDoReceptor(id.receptor, deps);
      if (id.valor) depsDoReceptor(id.valor, deps);
      if (id.chaveArg) depsDaChave(id.chaveArg, deps, alvos);
      if (id.chaveExpr) { const v = (m) => { if (ts.isIdentifier(m) && !ehNomeDePropriedade(m)) depsDaChave(m, deps, alvos); ts.forEachChild(m, v); }; v(id.chaveExpr); }
      const base = { arq, linha: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, escopo, op, ...extra };
      base.trecho = imp(noTrecho).slice(0, 200);
      pendentes.push({ o: base, trechoTxt: imp(noTrecho), deps: [...deps].sort(), alvos: alvos.filter(Boolean), extra: id.extra ?? [] });
      ocorrencias.push(base);
    };
    const blocoDe = (decl) => { for (let p = decl.parent; p; p = p.parent) { if (ts.isFunctionLike(p) || ts.isSourceFile(p)) return p; } return sf; };
    const usoDe = (pai) => {
      const u = { texto: imp(pai).slice(0, 400) };
      if (ts.isCallExpression(pai)) {
        const s = resolver(checker.getSymbolAtLocation(pai.expression));
        const d = s?.valueDeclaration ?? s?.declarations?.[0];
        if (d) {
          const exportada = ts.isFunctionDeclaration(d) && ts.isSourceFile(d.parent) && !!d.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
          u.chamada = { nome: s.getName(), arq: relativo(d.getSourceFile().fileName), forma: exportada ? 'FUNCAO_EXPORTADA' : 'OUTRA' };
        }
      }
      return u;
    };
    // Usos de um nome ligado a URLSearchParams que vão além de ler chaves.
    const usosAlemDeLeitura = (nomeDecl) => {
      const simbolo = checker.getSymbolAtLocation(nomeDecl), usos = [];
      const v = (m) => {
        if (ts.isIdentifier(m) && m !== nomeDecl && (ts.isShorthandPropertyAssignment(m.parent) ? checker.getShorthandAssignmentValueSymbol(m.parent) : checker.getSymbolAtLocation(m)) === simbolo) {
          const pai = m.parent;
          const ehMetodo = ts.isPropertyAccessExpression(pai) && pai.expression === m;
          const ler = ehMetodo && LEITURA.has(pai.name.text) && ts.isCallExpression(pai.parent) && pai.parent.expression === pai;
          const apagar = ehMetodo && pai.name.text === 'delete';
          if (!ler && !apagar) usos.push(usoDe(ehMetodo && ts.isCallExpression(pai.parent) ? pai.parent : pai));
        }
        ts.forEachChild(m, v);
      };
      v(blocoDe(nomeDecl.parent));
      return usos;
    };
    // Corpo de saída só vale como argumento de opções de um fetch real, escrito direto na chamada, com URL sem query literal.
    const emBodyDeFetch = (p) => {
      const ehBody = (ts.isPropertyAssignment(p) && p.name.getText(sf) === 'body') || (ts.isShorthandPropertyAssignment(p) && p.name.text === 'body');
      if (!ehBody) return false;
      const obj = p.parent, call = obj?.parent;
      if (!ts.isObjectLiteralExpression(obj) || !ts.isCallExpression(call) || call.arguments[1] !== obj || !ehFetch(call)) return false;
      const url = call.arguments[0];
      return (ts.isStringLiteralLike(url) && !url.text.includes('?')) || ts.isIdentifier(url);
    };
    const destinoDe = (novo) => {
      const pai = novo.parent;
      if (emBodyDeFetch(pai)) return 'BODY';
      if (ts.isVariableDeclaration(pai) && ts.isIdentifier(pai.name)) {
        const simbolo = checker.getSymbolAtLocation(pai.name); let usos = 0, todosBody = true;
        const v = (m) => {
          if (ts.isIdentifier(m) && m !== pai.name) {
            const s = ts.isShorthandPropertyAssignment(m.parent) ? checker.getShorthandAssignmentValueSymbol(m.parent) : checker.getSymbolAtLocation(m);
            if (s === simbolo) { usos += 1; const q = m.parent; const ok = emBodyDeFetch(q) || (ts.isPropertyAccessExpression(q) && q.name.text === 'toString' && ts.isCallExpression(q.parent) && emBodyDeFetch(q.parent.parent)); if (!ok) todosBody = false; }
          }
          ts.forEachChild(m, v);
        };
        v(blocoDe(pai.name.parent));
        return usos > 0 && todosBody ? 'BODY' : 'OUTRO';
      }
      return 'OUTRO';
    };
    // Expressão usada como valor, fora de declaração, de nome de propriedade e de posição de tipo.
    const ehValor = (n) => {
      if (ts.isPartOfTypeNode(n)) return false;
      const p = n.parent;
      if (!p || ts.isTypeNode(p) || ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return false;
      if (ts.isPropertyAccessExpression(p) && p.name === n) return false;
      if (ts.isPropertyAssignment(p) && p.name === n) return false;
      if (p.name === n && !ts.isShorthandPropertyAssignment(p)) return false;
      if (ts.isBindingElement(p) && p.propertyName === n) return false;
      if (ts.isCallExpression(p) && p.expression === n) return false;
      return true;
    };
    // Uso que não copia a query inteira.
    const usoInofensivo = (n) => {
      const p = n.parent;
      if (ts.isPropertyAccessExpression(p) && p.expression === n) return !['toString', 'forEach', 'entries', 'keys', 'values'].includes(p.name.text);
      if (ts.isElementAccessExpression(p) && p.expression === n) return true;
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && p.initializer === n) return true; // o alias é vigiado nos seus usos
      if (ts.isVariableDeclaration(p) && ts.isObjectBindingPattern(p.name)) return true; // ACESSO_INDIRETO
      if (ehConstrutorSP(p)) return true; // COPIA da construção
      if (ts.isBinaryExpression(p) && [ts.SyntaxKind.InstanceOfKeyword, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind)) return true;
      if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && p.left === n) return true;
      if (ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken) return true;
      if (ts.isConditionalExpression(p) && p.condition === n) return true;
      if (ts.isIfStatement(p) && p.expression === n) return true;
      if (ts.isTypeOfExpression(p)) return true;
      if (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p)) return usoInofensivo(p);
      return false;
    };

    const visitar = (n) => {
      // 1. Métodos em receptor reconhecido
      if (ts.isPropertyAccessExpression(n) && METODOS.has(n.name.text) && (ehSP(n.expression) || metodoDeSP(n))) {
        const metodo = n.name.text, chamada = ts.isCallExpression(n.parent) && n.parent.expression === n;
        if (!chamada) add(n, 'ACESSO_INDIRETO', { metodo });
        else if (LEITURA.has(metodo) || ESCRITA.has(metodo)) {
          const arg = n.parent.arguments[0];
          const r = arg ? chavesDoArg(arg) : {};
          const op = ESCRITA.has(metodo) ? 'ESCRITA' : 'LEITURA';
          const id = { trecho: n.parent, receptor: n.expression, chaveArg: arg, valor: ESCRITA.has(metodo) ? n.parent.arguments[1] : undefined };
          if (r.chaves) for (const chave of r.chaves) add(n, op, { chave, metodo }, id);
          else add(n, op, { naoResolvida: texto(arg ?? n), metodo }, { ...id, trecho: noFrase(n) });
        }
      }
      if (ts.isElementAccessExpression(n) && ehSP(n.expression)) add(n, 'ACESSO_INDIRETO', { metodo: 'indice' });
      // Desestruturação dos métodos do receptor
      if (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.initializer && ehSP(n.initializer)) add(n, 'ACESSO_INDIRETO', { metodo: 'desestruturacao' });

      // 2. Construtor
      if (ehConstrutorSP(n) && n.arguments?.length) {
        const a = n.arguments[0], t = checker.getTypeAtLocation(a);
        const ehTexto = (t.flags & ts.TypeFlags.StringLike) !== 0 || (t.isUnion() && t.types.every((x) => (x.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0));
        if (ehTexto || nomeTipo(t)) {
          const pai = n.parent; let usos;
          if (ts.isPropertyAccessExpression(pai) && LEITURA.has(pai.name.text) && ts.isCallExpression(pai.parent)) usos = [];
          else if (ts.isVariableDeclaration(pai) && ts.isIdentifier(pai.name)) usos = usosAlemDeLeitura(pai.name);
          else usos = [usoDe(pai)];
          if (usos.length) add(n, 'COPIA', { fonte: texto(a), usos }, { receptor: a, extra: usos.map((u) => u.texto) });
        } else {
          const props = t.getProperties(), indice = checker.getIndexInfoOfType(t, ts.IndexKind.String);
          const destino = destinoDe(n);
          const id = { trecho: n, receptor: a };
          if (indice || (!props.length && !ts.isObjectLiteralExpression(a))) add(n, 'ESCRITA', { naoResolvida: texto(a), metodo: 'construtor', destino }, { ...id, chaveExpr: a });
          else for (const p of props) add(n, 'ESCRITA', { chave: p.getName(), metodo: 'construtor', destino }, id);
        }
      }

      // 3. x.searchParams e useSearchParams()
      if (ts.isCallExpression(n) && ehUseSearchParams(n)) {
        if (ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name)) {
          const usos = usosAlemDeLeitura(n.parent.name);
          if (usos.length) add(n, 'COPIA', { fonte: 'useSearchParams()', usos }, { extra: usos.map((u) => u.texto) });
        } else if (!usoInofensivo(n)) {
          const pai = n.parent, cham = ts.isPropertyAccessExpression(pai) && ts.isCallExpression(pai.parent) ? pai.parent : pai, usos = [usoDe(cham)];
          add(n, 'COPIA', { fonte: 'useSearchParams()', usos }, { extra: usos.map((u) => u.texto) });
        }
      }
      if (ts.isPropertyAccessExpression(n) && n.name.text === 'searchParams' && ehSP(n)) {
        const pai = n.parent;
        if (ts.isVariableDeclaration(pai) && ts.isIdentifier(pai.name)) {
          const usos = usosAlemDeLeitura(pai.name);
          if (usos.length) add(n, 'COPIA', { fonte: texto(n), usos }, { receptor: n, extra: usos.map((u) => u.texto) });
        } else {
          const metodoOk = ts.isPropertyAccessExpression(pai) && pai.expression === n && (LEITURA.has(pai.name.text) || ESCRITA.has(pai.name.text) || pai.name.text === 'delete');
          const noConstrutor = ehConstrutorSP(pai);
          if (!metodoOk && !noConstrutor) { const usos = [usoDe(ts.isPropertyAccessExpression(pai) && ts.isCallExpression(pai.parent) ? pai.parent : pai)]; add(n, 'COPIA', { fonte: texto(n), usos }, { receptor: n, extra: usos.map((u) => u.texto) }); }
        }
      }
      if (ts.isBindingElement(n) && ts.isIdentifier(n.name) && (n.propertyName ?? n.name).getText(sf) === 'searchParams' && ehSP(n.name)) {
        const usos = usosAlemDeLeitura(n.name);
        if (usos.length) add(n, 'COPIA', { fonte: 'searchParams', usos }, { extra: usos.map((u) => u.texto) });
      }
      // 3b. Receptor de origem aberta (parâmetro, propriedade, retorno, estado): serializar, iterar, espalhar ou repassar é cópia.
      if ((ts.isIdentifier(n) || (ts.isPropertyAccessExpression(n) && n.name.text !== 'searchParams') || (ts.isCallExpression(n) && !ehUseSearchParams(n))) && ehValor(n) && ehSP(n) && origemReceptor(n) === 'ABERTO' && !usoInofensivo(n)) {
        const pai = n.parent, cham = ts.isPropertyAccessExpression(pai) && ts.isCallExpression(pai.parent) ? pai.parent : pai, usos = [usoDe(cham)];
        add(n, 'COPIA', { fonte: texto(n), usos, aberto: true }, { receptor: n, extra: usos.map((u) => u.texto) });
      }

      // 4. .search e location.href
      if (ts.isPropertyAccessExpression(n) && n.name.text === 'search') {
        const tn = checker.typeToString(checker.getTypeAtLocation(n.expression));
        if (/^(Location|URL|NextURL)\b/.test(tn) || /location$/.test(n.expression.getText(sf))) {
          const pai = n.parent;
          const noConstrutor = ehConstrutorSP(pai) || (ts.isBinaryExpression(pai) && ehConstrutorSP(pai.parent));
          if (!noConstrutor) { const usos = [usoDe(pai)]; add(n, 'COPIA', { fonte: texto(n), usos }, { extra: usos.map((u) => u.texto) }); }
        }
      }
      if (ts.isPropertyAccessExpression(n) && n.name.text === 'href' && /location$/.test(n.expression.getText(sf)) && !(ts.isBinaryExpression(n.parent) && n.parent.left === n)) { const usos = [usoDe(n.parent)]; add(n, 'COPIA', { fonte: 'location.href', usos }, { extra: usos.map((u) => u.texto) }); }

      // 5. searchParams de página
      if (/(^|\/)(page|layout)\.tsx?$/.test(arq) && ts.isIdentifier(n) && n.text === 'searchParams' && ts.isAwaitExpression(n.parent)) {
        let alvo = n.parent.parent; while (ts.isParenthesizedExpression(alvo)) alvo = alvo.parent;
        if (ts.isPropertyAccessExpression(alvo)) add(n, 'LEITURA', { chave: alvo.name.text, metodo: 'pagina' });
        else if (ts.isVariableDeclaration(alvo) && ts.isObjectBindingPattern(alvo.name)) for (const e of alvo.name.elements) add(n, 'LEITURA', { chave: (e.propertyName ?? e.name).getText(sf), metodo: 'pagina' });
        else if (ts.isVariableDeclaration(alvo) && ts.isIdentifier(alvo.name)) {
          const s = checker.getSymbolAtLocation(alvo.name);
          const v = (m) => { if (ts.isIdentifier(m) && m !== alvo.name && checker.getSymbolAtLocation(m) === s) { const p = m.parent; if (ts.isPropertyAccessExpression(p) && p.expression === m) add(m, 'LEITURA', { chave: p.name.text, metodo: 'pagina' }); else add(m, 'LEITURA', { naoResolvida: texto(p), metodo: 'pagina' }); } ts.forEachChild(m, v); };
          v(sf);
        } else add(n, 'LEITURA', { naoResolvida: texto(n.parent.parent), metodo: 'pagina' });
      }

      // 6. Chave literal em texto de URL. Em parte de template, "chave=" logo depois de uma interpolação também conta.
      if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
        if (!(ts.isImportDeclaration(n.parent) || ts.isExportDeclaration(n.parent))) {
          const id = { trecho: noTexto(n), valor: noTexto(n) };
          for (const m of n.text.matchAll(/[?&]((?:[A-Za-z0-9_.-]|%[0-9A-Fa-f]{2})+)=(?!=)/g)) { const chave = chaveLiteral(m[1]); if (chave) add(n, 'ESCRITA', { chave, metodo: 'texto' }, id); }
          if (ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) { const m = /^((?:[A-Za-z0-9_.-]|%[0-9A-Fa-f]{2})+)=(?!=)/.exec(n.text); const chave = m && chaveLiteral(m[1]); if (chave) add(n, 'ESCRITA', { chave, metodo: 'texto', aposInterpolacao: true }, id); }
        }
      }

      // 7. Formulário: GET explícito sempre; sem método, só passa com onSubmit; espalhamento de atributos não é aceito
      if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText(sf) === 'form') {
        const props = n.attributes.properties;
        const attrs = new Map(props.filter(ts.isJsxAttribute).map((a) => [a.name.getText(sf), a.initializer?.getText(sf) ?? 'true']));
        const metodo = (attrs.get('method') ?? '').replace(/['"{}]/g, '').toLowerCase();
        if (metodo === 'get' || props.some(ts.isJsxSpreadAttribute) || (metodo !== 'post' && !attrs.has('onSubmit'))) add(n, 'FORM_GET', { metodo: metodo || 'padrao' });
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
  }

  // Chamadores: toda referência às funções cujo parâmetro decide a chave entra na assinatura.
  const alvos = new Set(pendentes.flatMap((p) => p.alvos));
  const refs = new Map();
  if (alvos.size) {
    const nomes = new Set([...alvos].map((s) => s.getName()));
    for (const sf of programa.getSourceFiles()) {
      if (sf.isDeclarationFile || foraDoProjeto(sf.fileName)) continue;
      if (![...nomes].some((x) => sf.text.includes(x))) continue;
      if (/\.test\.tsx?$/.test(sf.fileName)) continue;
      const stmt = (n) => { for (let p = n; p; p = p.parent) if (ts.isStatement(p) || ts.isSourceFile(p)) return p; return n; };
      const v = (m) => {
        if (ts.isIdentifier(m)) {
          const s = resolver(checker.getSymbolAtLocation(m));
          if (s && alvos.has(s) && !(ts.isFunctionDeclaration(m.parent) && m.parent.name === m) && !ts.isImportSpecifier(m.parent)) {
            if (!refs.has(s)) refs.set(s, []);
            refs.get(s).push(`${relativo(sf.fileName)}|${imp(stmt(m))}`);
          }
        }
        ts.forEachChild(m, v);
      };
      v(sf);
    }
  }
  for (const { o, trechoTxt, deps, alvos: al, extra } of pendentes) {
    const chamadores = al.flatMap((s) => refs.get(s) ?? []).sort();
    o.assinatura = sha([o.op, o.escopo, o.metodo ?? '', o.chave ?? '', trechoTxt, ...deps, ...chamadores, ...extra].join('|'));
    if (chamadores.length) o.chamadores = chamadores.length;
  }
  return ocorrencias;
}

const PROIBIDAS_GLOBAIS = ['busca', 'q', 'contato', 'nome', 'email', 'telefone', 'cpf', 'cnpj', 'documento', 'text', 'acao', 'adicionais', 'legenda', 'query', 'subject', 'empresa', 'pacote'];
const CLASSES_OPERACIONAIS = new Set(['ID', 'ENUM', 'NUMERO', 'DATA_HORA', 'FLAG', 'OPACO', 'POR_LOCAL']);
function validarPolitica(p) {
  const erros = [];
  for (const k of PROIBIDAS_GLOBAIS) if (p.operacionais.includes(k)) erros.push(`chave global proibida: ${k}`);
  for (const k of p.operacionais) {
    if (!CLASSES_OPERACIONAIS.has(p.classes?.[k])) erros.push(`operacional sem classe: ${k}`);
    if (p.classes?.[k] === 'POR_LOCAL' && !Object.keys(p.classesPorLocal?.[k] ?? {}).length) erros.push(`classe por local sem locais: ${k}`);
  }
  for (const [k, locais] of Object.entries(p.classesPorLocal ?? {})) {
    if (p.classes?.[k] !== 'POR_LOCAL') erros.push(`locais de chave que não é POR_LOCAL: ${k}`);
    for (const classe of Object.keys(locais)) if (classe === 'POR_LOCAL' || !CLASSES_OPERACIONAIS.has(classe)) erros.push(`classe inválida em ${k}: ${classe}`);
  }
  p.excecoes.forEach((e, i) => {
    const r = `excecao ${i} ${e.arq}`;
    if (!e.tipo || !e.motivo || !e.arq || !e.escopo || !e.op) erros.push(`${r}: faltam campos`);
    if (e.op === 'FORM_GET' || e.op === 'ACESSO_INDIRETO') erros.push(`${r}: operação sem exceção`);
    if ((e.op === 'LEITURA' || e.op === 'ESCRITA') && !e.chave && !e.naoResolvida) erros.push(`${r}: sem chave`);
    if ((e.op === 'LEITURA' || e.op === 'ESCRITA') && !e.metodo) erros.push(`${r}: sem método`);
    if (e.previsao) erros.push(`${r}: previsão não vale na candidata`);
    if (!e.marcas?.length) erros.push(`${r}: sem marca`);
    if (e.marcas?.some((m) => !m.a || !Number.isInteger(m.n) || m.n < 1)) erros.push(`${r}: marca inválida`);
    if (e.tipo === 'CORPO' && e.op === 'ESCRITA' && e.destino !== 'BODY') erros.push(`${r}: corpo sem destino BODY`);
  });
  return erros;
}
function casa(o, e) {
  if (e.arq !== o.arq || e.op !== o.op || e.escopo !== o.escopo) return false;
  if (e.metodo !== undefined && e.metodo !== o.metodo) return false;
  if (o.chave !== undefined && e.chave !== o.chave) return false;
  if (o.naoResolvida !== undefined && e.naoResolvida !== true) return false;
  if (e.destino !== undefined && e.destino !== o.destino) return false;
  if (e.helpers && !(o.op === 'COPIA' && (o.usos ?? []).length > 0 && (o.usos ?? []).every((u) => u.chamada?.forma === 'FUNCAO_EXPORTADA' && e.helpers.some((h) => h.nome === u.chamada.nome && h.arq === u.chamada.arq)))) return false;
  return (e.marcas ?? []).some((m) => m.a === o.assinatura);
}
// falhas: ocorrência sem exceção, ou a mais que a marca permite (excesso).
// orfas (P3-R5-02): marca cuja contagem difere do n aprovado, inclusive zero. Vale para retirar uma marca entre várias.
// Com `somenteArquivos`, confere só as marcas daqueles arquivos: serve aos programas pequenos da bateria.
function avaliar(ocorrencias, politica, somenteArquivos = null) {
  const operacional = new Set(politica.operacionais), falhas = [], contagem = new Map();
  for (const o of ocorrencias) {
    if ((o.op === 'ESCRITA' || o.op === 'LEITURA') && o.chave && operacional.has(o.chave)) continue;
    const i = politica.excecoes.findIndex((e) => casa(o, e));
    if (i < 0) { falhas.push(o); continue; }
    const k = `${i}|${o.assinatura}`, n = (contagem.get(k) ?? 0) + 1;
    contagem.set(k, n);
    const m = politica.excecoes[i].marcas.find((x) => x.a === o.assinatura);
    if (n > m.n) falhas.push({ ...o, excesso: true });
  }
  const orfas = [], semUso = [];
  politica.excecoes.forEach((e, i) => {
    if (somenteArquivos && !somenteArquivos.includes(e.arq)) return;
    let usada = false;
    for (const m of e.marcas ?? []) {
      const achadas = contagem.get(`${i}|${m.a}`) ?? 0;
      if (achadas) usada = true;
      if (achadas < m.n) orfas.push({ arq: e.arq, escopo: e.escopo, op: e.op, chave: e.chave, marca: m.a, esperado: m.n, achadas, trecho: m.t });
    }
    if (!usada) semUso.push(e);
  });
  return { falhas, orfas, semUso };
}

const novoPrograma = (host) => ts.createProgram(raizes(), opcoes, host);
const lerPolitica = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'termos-fora-da-url.politica.json'), 'utf8'));
module.exports = { ts, raiz, raizes, opcoes, analisar, validarPolitica, casa, avaliar, novoPrograma, lerPolitica, PROIBIDAS_GLOBAIS, CLASSES_OPERACIONAIS };
