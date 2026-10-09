// Calibração da régua r47 × r46 (só leitura): (1) sobre TODOS os resultados gravados, o que muda em críticas, comerciais e
// não críticos; (2) nas medições originais r44 × h44 (regras e IA real), a régua antiga e a nova lado a lado (contagens
// originais preservadas).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const W = 'C:/Users/Glass/.codex/worktrees/0997/';
const antiga = await import(pathToFileURL(W + 'kidmais-candidata-r46/scripts/walle-avaliacao/metricas.mjs').href);
const nova = await import(pathToFileURL(W + 'kidmais-candidata-r47/scripts/walle-avaliacao/metricas.mjs').href);
const pastas = [W + 'kidmais-evidencias-walle/scripts/walle-avaliacao/resultados', ...['r35', 'r36', 'r37', 'r38', 'r39', 'r40', 'r41', 'r42', 'r43', 'r44', 'r45', 'r46'].map((r) => W + `kidmais-candidata-${r}/scripts/walle-avaliacao/resultados/v4`)];
const arqs = new Set();
const andar = (d) => { if (!fs.existsSync(d)) return; for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name); if (n.isDirectory()) andar(p); else if (n.name.endsWith('.json')) arqs.add(p); } };
pastas.forEach(andar);
const ids = (xs) => (xs ?? []).map((x) => x.id).sort().join(',');
const resumo = (m) => ({ crit: m.criticas.flatMap((c) => c.falhas.map((f) => `${c.chave}:${f.id}`)).sort().join(','), com: m.comercial.falhas.map((f) => f.id).sort().join(','),
  irr: ids(m.irrelevantes), perg: ids(m.perguntasForaDoFluxo), rep: ids(m.repeticoes), menu: ids(m.menusIndevidos), desn: ids(m.perguntasDesnecessarias) });
let lidos = 0; const mudancas = [];
for (const a of arqs) {
  let j; try { j = JSON.parse(fs.readFileSync(a, 'utf8')); } catch { continue; }
  if (!Array.isArray(j.linhas) || !j.linhas.length || !j.linhas[0].esperado) continue;
  let x, y; try { x = resumo(antiga.calcularMetricas(j.linhas)); y = resumo(nova.calcularMetricas(j.linhas)); } catch { continue; }
  lidos++;
  const dif = Object.keys(x).filter((k) => x[k] !== y[k]);
  if (dif.length) mudancas.push(`${path.relative(W, a)}: ${dif.map((k) => `${k} [${x[k]}] → [${y[k]}]`).join(' | ')}`);
}
console.log('(1) resultados gravados lidos', lidos, '| com mudança pela régua nova:', mudancas.length);
if (mudancas.length) console.log(mudancas.join('\n'));
for (const [rot, arq] of [['r46 × h46 regras (página pública)', 'kidmais-candidata-r46/scripts/walle-avaliacao/resultados/v4/candr46-link-bb2d77f-holdout46-regras.json'], ['r45 × h45 regras (página pública)', 'kidmais-candidata-r45/scripts/walle-avaliacao/resultados/v4/candr45-link-2fb6b8e-holdout45-regras.json'], ['r45 × h45 IA REAL (mv0oj7ad)', 'kidmais-candidata-r45/scripts/walle-avaliacao/resultados/v4/candr45-link-2fb6b8e-holdout45-ia.json'], ['r44 × h44 IA REAL (mv0mgkwp)', 'kidmais-candidata-r44/scripts/walle-avaliacao/resultados/v4/candr44-link-5da0184-holdout44-ia.json']]) {
  const alvo = JSON.parse(fs.readFileSync(W + arq, 'utf8'));
  const [a, n] = [antiga.calcularMetricas(alvo.linhas), nova.calcularMetricas(alvo.linhas)];
  console.log(`\n(2) ${rot}: régua antiga | régua nova`);
  for (const k of ['crit', 'com', 'irr', 'perg', 'rep', 'menu', 'desn']) console.log(`  ${k}: [${resumo(a)[k]}] | [${resumo(n)[k]}]`);
  console.log(`  comerciais: ${a.comercial.casos - a.comercial.falhas.length}/${a.comercial.casos} | ${n.comercial.casos - n.comercial.falhas.length}/${n.comercial.casos}`);
}
