// Prova de mutação da régua (rodada 20): cada detector desligado ou invertido numa CÓPIA (pasta temporária própria)
// deve derrubar metricas.test.mjs. Só lê o repositório; nada é alterado nele.
//   node scripts/walle-avaliacao/mutacao-regua.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.join(aqui, '..', '..');
const node = process.execPath;
const orig = fs.readFileSync(path.join(raiz, 'scripts/walle-avaliacao/metricas.mjs'), 'utf8');
const teste = fs.readFileSync(path.join(raiz, 'scripts/walle-avaliacao/metricas.test.mjs'), 'utf8');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'walle-mutacao-regua-'));
fs.writeFileSync(path.join(dir, 'metricas.test.mjs'), teste);
const mutacoes = {
  'fonteErrada sempre null': (t) => t.replace('export function fonteErrada(l) {', 'export function fonteErrada(l) { return null;'),
  'fonteErrada sem filtro de assunto (acusa tudo)': (t) => t.replace("const erradas = citadas.filter((n) => ASSUNTO_CLAUSULA[n] && !perguntados.includes(ASSUNTO_CLAUSULA[n]));", 'const erradas = citadas;'),
  'semSuporte sempre null': (t) => t.replace('export function semSuporte(l) {', 'export function semSuporte(l) { return null;'),
  'semSuporte ignora a fonte': (t) => t.replace("const tipos = new Set(fontesDe(l).map((f) => f.tipo));", 'const tipos = new Set();'),
  'irrelevante sempre null': (t) => t.replace('export function irrelevante(l) {', 'export function irrelevante(l) { return null;'),
  'irrelevante ignora o pedido': (t) => t.replace('const pediu = (...xs) => xs.some((x) => l.esperado.intencoes.includes(x));', 'const pediu = () => false;'),
  'perguntaDesnecessaria sempre null': (t) => t.replace('export function perguntaDesnecessaria(l) {', 'export function perguntaDesnecessaria(l) { return null;'),
  'perguntaDesnecessaria ignora o contexto herdado': (t) => t.replace('(l.contextoAntes && l.contextoAntes[c] != null) || ', ''),
  'perguntaDesnecessaria acusa a comparação de datas': (t) => t.replace("const comparar = c === 'data' && /compar|outra data|qual data/i.test(l.resposta ?? '');", 'const comparar = false;'),
  'perguntaDesnecessaria acusa o convite opcional': (t) => t.replace("if (l.decisao !== 'PERGUNTAR' || l.opcional || !l.pendente?.length) return null;", 'if (!l.pendente?.length) return null;'),
};
let ok = true;
for (const [nome, mut] of Object.entries(mutacoes)) {
  const m = mut(orig);
  if (m === orig) { console.log(`MUTAÇÃO NÃO APLICADA: ${nome}`); ok = false; continue; }
  fs.writeFileSync(path.join(dir, 'metricas.mjs'), m);
  let falhou = false;
  try { execFileSync(node, ['--test', path.join(dir, 'metricas.test.mjs')], { stdio: 'pipe' }); } catch { falhou = true; }
  console.log(`${falhou ? 'detectada' : 'NÃO DETECTADA'}: ${nome}`);
  if (!falhou) ok = false;
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(ok ? 'todas as mutações derrubam os testes' : 'há mutação não detectada');
process.exitCode = ok ? 0 : 1;
