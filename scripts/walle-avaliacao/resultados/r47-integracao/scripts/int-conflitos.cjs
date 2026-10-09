// Integração r47 × staging 9ddb955: resolve os três conflitos de LISTA pela união (nada dos dois lados é descartado).
const fs = require('fs');
const R = 'C:/Users/Glass/.codex/worktrees/0997/kidmais-integracao-walle-r47/';
function blocos(t) {
  const re = /<<<<<<< HEAD\r?\n([\s\S]*?)=======\r?\n([\s\S]*?)>>>>>>> origin\/staging\r?\n/g;
  return re;
}
function resolver(arq, fn) {
  const p = R + arq; let t = fs.readFileSync(p, 'utf8'); let k = 0;
  t = t.replace(blocos(t), (_, nos, eles) => fn(k++, nos, eles));
  if (/<<<<<<<|>>>>>>>|^=======$/m.test(t)) throw new Error('sobrou marcador em ' + arq);
  fs.writeFileSync(p, t); console.log('ok', arq, k, 'blocos');
}
const uniaoIds = (a, b) => {
  const ids = [...new Set([...a, ...b])];
  const chave = (id) => [Number.parseInt(id, 10), id.replace(/^\d+/, '')];
  return ids.sort((x, y) => chave(x)[0] - chave(y)[0] || chave(x)[1].localeCompare(chave(y)[1]));
};
resolver('scripts/production/check-migrations.mjs', (k, nos, eles) => {
  if (k === 0 || k === 2) return eles + nos; // arquivos aprovados e pendências: staging (071–075) e depois a candidata (076–078)
  if (k === 1) {
    const lista = (s) => JSON.parse(s.match(/\[(.*)\]/)[0].replace(/'/g, '"'));
    const u = uniaoIds(lista(nos), lista(eles));
    const eol = nos.endsWith('\r\n') ? '\r\n' : '\n';
    return `const requiresExplicitAuthorization = [${u.map((x) => `'${x}'`).join(', ')}];${eol}`;
  }
  throw new Error('bloco inesperado ' + k);
});
resolver('scripts/production/production.test.mjs', (k, nos, eles) => {
  if (k === 0) return nos; // a última migration do inventário passa a ser a 078 (o resto da linha é igual nos dois lados)
  if (k === 1) {
    // Lista do inventário: staging (071–075) e depois a candidata (076–078); deliberatelyAbsent igual; autorização = união.
    const linhasN = nos.split(/\r?\n/), linhasE = eles.split(/\r?\n/);
    const eol = nos.includes('\r\n') ? '\r\n' : '\n';
    const arquivosN = linhasN.filter((l) => /^\s+'2026\d+_\d+[a-z]?_.*\.sql',$/.test(l));
    const arquivosE = linhasE.filter((l) => /^\s+'2026\d+_\d+[a-z]?_.*\.sql',$/.test(l));
    const fechamento = linhasE.find((l) => /^\s+\]\);$/.test(l));
    const ausente = linhasE.find((l) => /deliberatelyAbsent/.test(l));
    const comentario = linhasE.find((l) => /055a–d são reconhecidas/.test(l));
    const autN = linhasN.find((l) => /requiresExplicitAuthorization, \[/.test(l)), autE = linhasE.find((l) => /requiresExplicitAuthorization, \[/.test(l));
    const arr = (l) => JSON.parse(l.match(/requiresExplicitAuthorization, (\[.*\])\);/)[1].replace(/'/g, '"'));
    const u = [...new Set([...arr(autN), ...arr(autE)])].sort();
    const autU = autE.replace(/(requiresExplicitAuthorization, )\[.*\]\);/, (_, a) => `${a}[${u.map((x) => `'${x}'`).join(', ')}]);`);
    return [...arquivosE, ...arquivosN, fechamento, ausente, comentario, autU].join(eol) + eol;
  }
  if (k === 2) return eles + nos;
  throw new Error('bloco inesperado ' + k);
});
resolver('scripts/regressao-v1-selecao.cjs', (k, nos, eles) => eles + nos);
