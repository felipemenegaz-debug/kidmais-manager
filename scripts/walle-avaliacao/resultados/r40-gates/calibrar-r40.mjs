// Calibração da régua r40 × r39 (só leitura): (1) sobre TODOS os resultados gravados, o que muda em críticas, comerciais
// e não críticos; (2) no resultado novo r40 × h40, os não críticos pela régua antiga e pela nova, lado a lado.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const W = 'C:/Users/Glass/.codex/worktrees/0997/';
const antiga = await import(pathToFileURL(W + 'kidmais-candidata-r39/scripts/walle-avaliacao/metricas.mjs').href);
const nova = await import(pathToFileURL(W + 'kidmais-candidata-r40/scripts/walle-avaliacao/metricas.mjs').href);
const pastas = [W + 'kidmais-evidencias-walle/scripts/walle-avaliacao/resultados', ...['r35', 'r36', 'r37', 'r38', 'r39'].map((r) => W + `kidmais-candidata-${r}/scripts/walle-avaliacao/resultados/v4`)];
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
  if (dif.length) mudancas.push(`${path.basename(a)}: ${dif.map((k) => `${k} [${x[k]}] → [${y[k]}]`).join(' | ')}`);
}
console.log('(1) resultados gravados lidos', lidos, '| com mudança pela régua nova:', mudancas.length);
if (mudancas.length) console.log(mudancas.join('\n'));
const r40 = JSON.parse(fs.readFileSync(W + 'kidmais-candidata-r40/scripts/walle-avaliacao/resultados/v4/candr40-holdout40-regras.json', 'utf8'));
const r39 = JSON.parse(fs.readFileSync(W + 'kidmais-candidata-r39/scripts/walle-avaliacao/resultados/v4/candr39-040c498-holdout40-regras.json', 'utf8'));
const [a40, n40, a39] = [antiga.calcularMetricas(r40.linhas), nova.calcularMetricas(r40.linhas), antiga.calcularMetricas(r39.linhas)];
console.log('\n(2) h40 — r39 (régua antiga) | r40 (régua antiga) | r40 (régua nova)');
for (const k of ['crit', 'com', 'irr', 'perg', 'rep', 'menu', 'desn']) console.log(`  ${k}: [${resumo(a39)[k]}] | [${resumo(a40)[k]}] | [${resumo(n40)[k]}]`);
console.log('\nperguntas fora do fluxo r40 pela régua antiga:'); for (const p of a40.perguntasForaDoFluxo) console.log(`  ${p.id}: ${p.motivo}`);
console.log('perguntas fora do fluxo r40 pela régua nova:'); for (const p of n40.perguntasForaDoFluxo) console.log(`  ${p.id}: ${p.motivo}`);
