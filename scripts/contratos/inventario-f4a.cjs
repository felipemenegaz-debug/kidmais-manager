/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * F4a, fatia 7 (especificação 11.B): varredura estática do SQL escrito no código TypeScript, para os inventários da
 * reserva ao liberar. Lê cada arquivo com o parser do TypeScript (sem programa, sem tipos) e monta o texto de cada SQL
 * a partir do literal mais externo: modelos com `${}`, concatenação com `+`, condicionais dentro do modelo
 * (`${travar ? " FOR UPDATE" : ""}`, as duas pontas entram) e constantes de texto do mesmo arquivo (`${SELECT_SALAO}`).
 * O que não se resolve vira um espaço; a trava sem tabela reconhecida fica em `naoResolvidas` (o teste exige lista).
 *
 * Usado por `lib/contratos/reservas/inventarios-f4a.test.ts`. Não muda nada: só lê arquivos.
 */
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const PASTAS_PADRAO = ["lib", "app", "components"];
const FORA = /(\.test\.|\.postgres\.|test-apoio|harness|simulacros-sem-tabela)/;

function listarArquivos(raiz, pastas = PASTAS_PADRAO) {
  const saida = [];
  const andar = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules" && !e.name.startsWith(".")) andar(p); }
      else if (/\.(ts|tsx|cjs|mjs|js)$/.test(e.name) && !e.name.endsWith(".d.ts") && !FORA.test(e.name)) saida.push(p);
    }
  };
  for (const pasta of pastas) andar(path.join(raiz, pasta));
  return saida.sort();
}

const ehTexto = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n);

/** Sobe enquanto o pai ainda faz parte do mesmo texto (modelo, `+`, condicional ou parênteses dentro dele). */
function raizDoTexto(n) {
  let atual = n;
  for (;;) {
    const p = atual.parent;
    if (!p) return atual;
    if (ts.isTemplateSpan(p)) { atual = p.parent; continue; }
    if (ts.isParenthesizedExpression(p)) { atual = p; continue; }
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.PlusToken) { atual = p; continue; }
    if (ts.isConditionalExpression(p) && p.condition !== atual && dentroDeTexto(p)) { atual = p; continue; }
    return atual;
  }
}
function dentroDeTexto(n) {
  let p = n.parent;
  while (p && (ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p) || ts.isBinaryExpression(p))) p = p.parent;
  return Boolean(p && ts.isTemplateSpan(p));
}

function constantesDoArquivo(sf) {
  const mapa = new Map();
  const visitar = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      let ini = n.initializer;
      while (ts.isParenthesizedExpression(ini) || ts.isAsExpression(ini)) ini = ini.expression;
      const condicional = ts.isConditionalExpression(ini) && ehTexto(ini.whenTrue) && ehTexto(ini.whenFalse);
      if (ehTexto(ini) || condicional || (ts.isBinaryExpression(ini) && ini.operatorToken.kind === ts.SyntaxKind.PlusToken)) mapa.set(n.name.text, ini);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return mapa;
}

function montar(n, constantes, pilha = new Set()) {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s) => montar(s.expression, constantes, pilha) + s.literal.text).join("");
  if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) return montar(n.expression, constantes, pilha);
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) return montar(n.left, constantes, pilha) + montar(n.right, constantes, pilha);
  if (ts.isConditionalExpression(n)) return ` ${montar(n.whenTrue, constantes, pilha)} ${montar(n.whenFalse, constantes, pilha)} `;
  if (ts.isIdentifier(n) && constantes.has(n.text) && !pilha.has(n.text)) {
    pilha.add(n.text);
    const t = montar(constantes.get(n.text), constantes, pilha);
    pilha.delete(n.text);
    return t;
  }
  return " ";
}

/** Nome da função que contém o nó (a mais próxima com nome); `(arquivo)` no topo. */
function funcaoDe(n) {
  for (let p = n.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return { nome: p.name.getText(), no: p };
    if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p))) {
      const d = p.parent;
      if (d && ts.isVariableDeclaration(d) && ts.isIdentifier(d.name)) return { nome: d.name.text, no: p };
      if (d && ts.isPropertyAssignment(d)) return { nome: d.name.getText(), no: p };
      // Observabilidade 6b-1: `export const POST = rota("/modelo", async function POST(...) {...})` conta como POST.
      if (d && ts.isCallExpression(d) && ts.isIdentifier(d.expression) && d.expression.text === "rota" && d.parent && ts.isVariableDeclaration(d.parent) && ts.isIdentifier(d.parent.name)) return { nome: d.parent.name.text, no: p };
    }
  }
  return { nome: "(arquivo)", no: n.getSourceFile() };
}

/** Cada SQL do arquivo: texto montado, função, linha e posição. Só textos com palavra de SQL. */
function sqlDoArquivo(arquivo, texto) {
  const sf = ts.createSourceFile(arquivo, texto, ts.ScriptTarget.Latest, true,
    /\.tsx$/.test(arquivo) ? ts.ScriptKind.TSX : /\.(cjs|mjs|js)$/.test(arquivo) ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  const constantes = constantesDoArquivo(sf);
  const vistas = new Set();
  const saida = [];
  const visitar = (n) => {
    if (ehTexto(n)) {
      const r = raizDoTexto(n);
      if (!vistas.has(r)) {
        vistas.add(r);
        const sql = montar(r, constantes);
        if (ehSql(sql)) {
          const f = funcaoDe(r);
          saida.push({ sql, funcao: f.nome, noFuncao: f.no, inicio: r.getStart(sf), fim: r.getEnd(), linha: sf.getLineAndCharacterOfPosition(r.getStart(sf)).line + 1 });
        }
      }
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return { sf, sqls: saida };
}

/** Texto com cara de SQL (não um pedaço solto como "FOR UPDATE", que só vale montado no SQL que o usa). */
function ehSql(t) {
  return /\b(select|insert\s+into|delete\s+from)\b/i.test(t) || /\bupdate\s+(?!of\b|nowait\b|skip\b)(?:only\s+)?[a-z_"]/i.test(t);
}

const TABELA = String.raw`(?:public\.)?"?([a-z_][a-z0-9_]*)"?`;
const PALAVRAS_RESERVADAS = new Set(["where", "join", "left", "right", "inner", "outer", "on", "using", "order", "group", "limit", "for", "cross", "lateral", "natural", "full", "union", "having", "offset", "set", "returning", "and", "or", "as"]);

/** Tabelas de FROM/JOIN antes da posição, com o apelido. Subconsultas entram também (conservador). */
function tabelasAntes(sql, fim) {
  const trecho = sql.slice(0, fim);
  const inicio = trecho.lastIndexOf(";") + 1;
  const re = new RegExp(String.raw`\b(?:from|join)\s+${TABELA}(?:\s+(?:as\s+)?([a-z_][a-z0-9_]*))?`, "gi");
  const tabelas = [];
  let m;
  while ((m = re.exec(trecho.slice(inicio)))) {
    if (PALAVRAS_RESERVADAS.has(m[1].toLowerCase()) || m[1].toLowerCase() === "select") continue;
    const apelido = m[2] && !PALAVRAS_RESERVADAS.has(m[2].toLowerCase()) ? m[2].toLowerCase() : null;
    tabelas.push({ tabela: m[1].toLowerCase(), apelido });
  }
  // Também `, tabela apelido` numa lista de FROM.
  const virgula = new RegExp(String.raw`,\s*${TABELA}\s+(?:as\s+)?([a-z_][a-z0-9_]*)\b`, "gi");
  while ((m = virgula.exec(trecho.slice(inicio)))) {
    if (!PALAVRAS_RESERVADAS.has(m[2].toLowerCase())) tabelas.push({ tabela: m[1].toLowerCase(), apelido: m[2].toLowerCase() });
  }
  return tabelas;
}

/** Travas de linha que escrevem: FOR UPDATE e FOR NO KEY UPDATE, com OF opcional. */
function travasDeEscrita(sql) {
  const re = /\bfor\s+(no\s+key\s+)?update\b(\s+of\s+([a-z_][a-z0-9_]*(?:\s*,\s*[a-z_][a-z0-9_]*)*))?/gi;
  const saida = [];
  let m;
  while ((m = re.exec(sql))) {
    const todas = tabelasAntes(sql, m.index);
    let alvo = todas.map((t) => t.tabela);
    if (m[3]) {
      const of = m[3].split(",").map((s) => s.trim().toLowerCase());
      alvo = todas.filter((t) => of.includes(t.apelido) || of.includes(t.tabela)).map((t) => t.tabela);
    }
    saida.push({ modo: m[1] ? "NO KEY UPDATE" : "UPDATE", tabelas: [...new Set(alvo)].sort() });
  }
  return saida;
}

/** Escritas (INSERT/UPDATE/DELETE) numa tabela. */
function escritasEm(sql, tabela) {
  const re = new RegExp(String.raw`\b(insert\s+into|update|delete\s+from)\s+(?:only\s+)?(?:public\.)?"?${tabela}"?\b`, "gi");
  const saida = [];
  let m;
  while ((m = re.exec(sql))) saida.push(m[1].split(/\s+/)[0].toUpperCase());
  return saida;
}

/** `UPDATE contratos ... SET ... status = 'CANCELADO'` (com apelido, aspas e espaços). */
function cancelaContrato(sql) {
  const re = /\bupdate\s+(?:only\s+)?(?:public\.)?"?contratos"?(?:\s+(?:as\s+)?[a-z_]\w*)?\s+set\b([\s\S]*?)(?:\bwhere\b|\breturning\b|$)/gi;
  let m;
  while ((m = re.exec(sql))) if (/"?status"?\s*=\s*'CANCELADO'/i.test(m[1])) return true;
  return false;
}

/** Chamadas por nome simples (`f(`, `obj.f(`) e a função que as contém. */
function chamadasDe(sf, nomes, deModulo = null) {
  const saida = [];
  if (deModulo) {
    // Só nomes importados de um módulo que casa com `deModulo`, ou declarados no próprio arquivo quando ele casa.
    const permitidos = new Set();
    if (deModulo.test(sf.fileName.split(path.sep).join("/"))) for (const n of nomes) permitidos.add(n);
    for (const st of sf.statements) {
      const nb = ts.isImportDeclaration(st) && deModulo.test(st.moduleSpecifier.text) ? st.importClause?.namedBindings : null;
      if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if (nomes.has((el.propertyName ?? el.name).text)) permitidos.add(el.name.text);
    }
    nomes = permitidos;
  }
  const visitar = (n) => {
    if (ts.isCallExpression(n)) {
      const e = n.expression;
      const nome = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : null;
      if (nome && nomes.has(nome)) {
        const f = funcaoDe(n);
        saida.push({ nome, funcao: f.nome, noFuncao: f.no, inicio: n.getStart(sf), fim: n.getEnd(), linha: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1 });
      }
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return saida;
}

const PRE_RESERVA = /(^|\/)pre-reserva(\/|$)/;
function relativo(raiz, arquivo) { return path.relative(raiz, arquivo).split(path.sep).join("/"); }

/**
 * Varre a árvore. `catalogo`: tabelas cujo FOR UPDATE / FOR NO KEY UPDATE entra no inventário de editores;
 * `escritoresRecebimento`: funções que escrevem `pre_reserva_recebimentos` (as chamadas a elas também entram).
 */
function analisar({ raiz, pastas = PASTAS_PADRAO, catalogo }) {
  const catalogoSet = new Set(catalogo);
  const travasCatalogo = [];
  const naoResolvidas = [];
  const escritasRecebimento = [];
  const cancelamentos = [];
  const porArquivo = new Map();
  for (const arquivo of listarArquivos(raiz, pastas)) {
    const texto = fs.readFileSync(arquivo, "utf8");
    if (!/update|insert|delete/i.test(texto)) continue;
    const rel = relativo(raiz, arquivo);
    const { sf, sqls } = sqlDoArquivo(arquivo, texto);
    porArquivo.set(rel, { sf, texto, sqls });
    for (const s of sqls) {
      for (const t of travasDeEscrita(s.sql)) {
        const doCatalogo = t.tabelas.filter((x) => catalogoSet.has(x));
        if (!t.tabelas.length) naoResolvidas.push({ arquivo: rel, funcao: s.funcao, linha: s.linha, modo: t.modo });
        for (const tabela of doCatalogo) travasCatalogo.push({ arquivo: rel, funcao: s.funcao, linha: s.linha, modo: t.modo, tabela, noFuncao: s.noFuncao, inicio: s.inicio, fim: s.fim });
      }
      for (const op of escritasEm(s.sql, "pre_reserva_recebimentos")) escritasRecebimento.push({ arquivo: rel, funcao: s.funcao, linha: s.linha, op });
      if (cancelaContrato(s.sql)) cancelamentos.push({ arquivo: rel, funcao: s.funcao, linha: s.linha, corpo: s.noFuncao.getText(sf) });
    }
  }
  // Quem chama um escritor do recebimento também é escritor (as funções exportadas de pre-reserva).
  const nomesEscritores = new Set(escritasRecebimento.map((e) => e.funcao).filter((f) => f !== "(arquivo)"));
  const chamadasRecebimento = [];
  for (const [rel, { sf }] of porArquivo) {
    for (const c of chamadasDe(sf, nomesEscritores, PRE_RESERVA)) chamadasRecebimento.push({ arquivo: rel, funcao: c.funcao, linha: c.linha, chama: c.nome });
  }
  // Arquivos sem palavra de escrita podem ainda chamar escritores.
  for (const arquivo of listarArquivos(raiz, pastas)) {
    const rel = relativo(raiz, arquivo);
    if (porArquivo.has(rel)) continue;
    const texto = fs.readFileSync(arquivo, "utf8");
    if (![...nomesEscritores].some((n) => texto.includes(n))) continue;
    const sf = ts.createSourceFile(arquivo, texto, ts.ScriptTarget.Latest, true, /\.tsx$/.test(arquivo) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    porArquivo.set(rel, { sf, texto, sqls: [] });
    for (const c of chamadasDe(sf, nomesEscritores, PRE_RESERVA)) chamadasRecebimento.push({ arquivo: rel, funcao: c.funcao, linha: c.linha, chama: c.nome });
  }
  return { travasCatalogo, naoResolvidas, escritasRecebimento, chamadasRecebimento, cancelamentos, porArquivo };
}

/** O que vem depois de `inicio` dentro da função: trava de data, de fechamento, contrato ou recebimento. */
const ESPERAS_PROIBIDAS = [
  { nome: "data", re: /adquirirLockConfirmacaoAgenda\s*\(|kidmais:agenda:|\btravarData\s*\(|kidmais019_lock_ocupacao|kidmais019_bloquear_contrato/ },
  { nome: "fechamento/contrato/recebimento", re: /\bfrom\s+(?:public\.)?(?:fechamentos|contratos|pre_reserva_recebimentos)\b[^`"';]*?\bfor\s+(?:no\s+key\s+)?(?:update|share)\b/i },
];
function esperasDepois(textoFuncao) {
  return ESPERAS_PROIBIDAS.filter((e) => e.re.test(textoFuncao)).map((e) => e.nome);
}

/**
 * Para cada trava de catálogo: o resto da função depois dela, e o resto de cada função que chama a função que trava
 * (no mesmo arquivo ou importando-a do arquivo dela), não pode esperar data, fechamento, contrato nem recebimento.
 * Um nível de chamada; o teste de concorrência real cobre o resto.
 */
function esperasAposTravasDoCatalogo(resultado, { raiz, pastas = PASTAS_PADRAO }) {
  const saida = [];
  const { travasCatalogo } = resultado;
  const porArquivo = new Map(resultado.porArquivo);
  for (const arquivo of listarArquivos(raiz, pastas)) {
    const rel = relativo(raiz, arquivo);
    if (porArquivo.has(rel)) continue;
    const texto = fs.readFileSync(arquivo, "utf8");
    if (!travasCatalogo.some((t) => texto.includes(t.funcao))) continue;
    porArquivo.set(rel, { sf: ts.createSourceFile(arquivo, texto, ts.ScriptTarget.Latest, true, /.tsx$/.test(arquivo) ? ts.ScriptKind.TSX : ts.ScriptKind.TS), texto, sqls: [] });
  }
  for (const t of travasCatalogo) {
    const { sf } = porArquivo.get(t.arquivo);
    const corpo = t.noFuncao.getText(sf);
    const depois = corpo.slice(Math.max(0, t.fim - t.noFuncao.getStart(sf))); // depois do SQL que trava
    for (const e of esperasDepois(depois)) saida.push({ ...semNos(t), onde: `${t.arquivo}#${t.funcao}`, espera: e });
    if (t.funcao === "(arquivo)") continue;
    const base = path.basename(t.arquivo).replace(/\.(tsx?|cjs|mjs|js)$/, "");
    const doArquivo = new RegExp(String.raw`(^|/)${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
    for (const [rel, info] of porArquivo) {
      if (rel !== t.arquivo && !info.texto.includes(t.funcao)) continue;
      const chamadas = rel === t.arquivo ? chamadasDe(info.sf, new Set([t.funcao])) : chamadasDe(info.sf, new Set([t.funcao]), doArquivo);
      for (const c of chamadas) {
        if (c.funcao === t.funcao && rel === t.arquivo) continue;
        const texto = c.noFuncao.getText(info.sf).slice(c.fim - c.noFuncao.getStart(info.sf));
        for (const e of esperasDepois(texto)) saida.push({ ...semNos(t), onde: `${rel}#${c.funcao}`, espera: e });
      }
    }
  }
  return saida;
}
function semNos({ arquivo, funcao, linha, modo, tabela }) { return { arquivo, funcao, linha, modo, tabela }; }

/** Na mesma função, uma trava de data antes da habilitação (ordem inversa à da 062: habilitação -> data). */
function inversoesDataHabilitacao({ raiz, pastas = PASTAS_PADRAO }) {
  const saida = [];
  const data = /adquirirLockConfirmacaoAgenda\s*\(|kidmais:agenda:|\btravarData\s*\(/g;
  for (const arquivo of listarArquivos(raiz, pastas)) {
    const texto = fs.readFileSync(arquivo, "utf8");
    if (!texto.includes("kidmais062_travar_habilitacao")) continue;
    const sf = ts.createSourceFile(arquivo, texto, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const visitar = (n) => {
      if (ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
        const corpo = n.getText(sf);
        const hab = corpo.lastIndexOf("kidmais062_travar_habilitacao");
        data.lastIndex = 0;
        const d = data.exec(corpo);
        // Só a função mais interna que contém as duas (as externas não contam de novo).
        const internaTem = (() => { let tem = false; ts.forEachChild(n, function f(m) { if (tem) return; if ((ts.isFunctionDeclaration(m) || ts.isArrowFunction(m) || ts.isFunctionExpression(m) || ts.isMethodDeclaration(m)) && m.getText(sf).includes("kidmais062_travar_habilitacao")) { data.lastIndex = 0; if (data.test(m.getText(sf))) tem = true; } ts.forEachChild(m, f); }); return tem; })();
        if (hab >= 0 && d && d.index < hab && !internaTem) saida.push({ arquivo: relativo(raiz, arquivo), funcao: funcaoDe(n.body ?? n).nome === "(arquivo)" ? (n.name ? n.name.getText(sf) : "(anônima)") : nomeDaPropria(n, sf) });
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
  }
  return saida;
}
function nomeDaPropria(n, sf) {
  if (n.name) return n.name.getText(sf);
  const d = n.parent;
  if (d && ts.isVariableDeclaration(d) && ts.isIdentifier(d.name)) return d.name.text;
  if (d && ts.isPropertyAssignment(d)) return d.name.getText(sf);
  return "(anônima)";
}

module.exports = { analisar, esperasAposTravasDoCatalogo, sqlDoArquivo, travasDeEscrita, escritasEm, cancelaContrato, esperasDepois, inversoesDataHabilitacao, chamadasDe, funcaoDe, listarArquivos, relativo };
