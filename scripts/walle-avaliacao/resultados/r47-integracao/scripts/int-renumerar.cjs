// Integração r47: renumera as migrations do atendimento 073→076, 074→077, 075→078 (staging tomou 073, 074, 074a e 075 em
// 08–09/10), ANTES do merge com o staging, só nos arquivos do atendimento e nos trechos da candidata nos arquivos
// compartilhados. Datas dos arquivos: 20261007 → 20261009 (ordem por nome depois das do staging). Telefones de teste
// (dígito antes) ficam. Resultados e documentos históricos não são reescritos.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const R = 'C:/Users/Glass/.codex/worktrees/0997/kidmais-integracao-walle-r47/';
const git = (...a) => execFileSync('git', ['-C', R, ...a], { encoding: 'utf8' });
const escopo = ['lib/whatsapp', 'components/admin/atendimento', 'app/api/admin/atendimento', 'app/api/publico/atendimento', 'app/api/integracoes', 'app/admin/atendimento', 'app/api/admin/inteligencia/whatsapp', 'database/migrations', 'database/rollback', 'database/checks', 'scripts/production/check-migrations.mjs', 'scripts/production/production.test.mjs', 'scripts/regressao-v1-selecao.cjs', 'lib/inteligencia/arquitetura.test.ts'];
let arquivos = git('ls-files', ...escopo).split('\n').filter(Boolean);
// Em database/*, só os arquivos da candidata (073/074/075 de 20261007) — nenhum outro existe nesta árvore com esses números.
arquivos = arquivos.filter((f) => !f.startsWith('database/') || /_07[345]_/.test(f));
const mapa = { 3: '6', 4: '7', 5: '8' };
let mudados = 0, trocas = 0;
for (const f of arquivos) {
  const p = R + f; const b = fs.readFileSync(p, 'utf8');
  let n = 0;
  const t = b.replace(/20261007_07([345])/g, (_, d) => { n++; return `20261009_07${mapa[d]}`; })
    .replace(/(?<![0-9])07([345])(?![0-9])/g, (_, d) => { n++; return `07${mapa[d]}`; });
  if (t !== b) { fs.writeFileSync(p, t); mudados++; trocas += n; }
}
console.log('arquivos no escopo', arquivos.length, '| alterados', mudados, '| trocas', trocas);
// Renomeia os arquivos cujo nome tem 073/074/075.
for (const f of git('ls-files', ...escopo).split('\n').filter(Boolean)) {
  const novo = f.replace(/20261007_07([345])/g, (_, d) => `20261009_07${mapa[d]}`).replace(/(?<![0-9])07([345])(?![0-9])/g, (_, d) => `07${mapa[d]}`);
  if (novo !== f) { git('mv', f, novo); console.log('mv', f, '→', novo); }
}
