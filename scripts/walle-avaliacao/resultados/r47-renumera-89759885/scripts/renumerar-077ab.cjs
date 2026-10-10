// Renumera as migrations NÃO publicadas do atendimento que colidem com o staging (20261010_076_cpf_por_empresa e
// 20261010_077_regras_pagamento_empresa): 076 (mensagens prontas) → 077a; 077 (mídia das prontas) → 077b. A 078 (Wall-e)
// não colide e fica: com 077a/077b ela continua depois das duas de que depende (ordem do inventário e ordem de nome).
// Roda ANTES de integrar o staging que trouxe as novas 076/077, para não tocar nelas. Preserva o fim de linha.
// Uso: node renumerar-077ab.cjs <worktree>   (imprime cada arquivo alterado e cada renomeação)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const W = process.argv[2];
const git = (...a) => execFileSync('git', ['-C', W, ...a], { encoding: 'utf8' });
// Arquivos versionados com conteúdo do atendimento; docs e evidências históricas ficam de fora (tratados à parte).
const arquivos = git('ls-files').split('\n').filter(Boolean).filter((f) =>
  !f.startsWith('docs/') && !f.startsWith('scripts/walle-avaliacao/resultados/') && !f.startsWith('public/') &&
  !f.endsWith('.json') && !f.endsWith('.png') && !f.endsWith('.svg') && !f.endsWith('.pdf'));
const regras = [
  [/20261009_076_/g, '20261009_077a_'], [/20261009_077_/g, '20261009_077b_'],
  [/migration-076\b/g, 'migration-077a'], [/migration-077\b/g, 'migration-077b'],
  [/coexistencia-077\b/g, 'coexistencia-077b'],
  [/rollback_076_/g, 'rollback_077a_'], [/rollback_077_/g, 'rollback_077b_'],
  [/\b076_NOT_APPLIED/g, '077A_NOT_APPLIED'], [/\b077_NOT_APPLIED/g, '077B_NOT_APPLIED'],
  [/\b(POST|UP|DOWN|POS_DOWN|DOC)076\b/g, '$1077A'], [/\b(POST|UP|DOWN|POS_DOWN|DOC)077\b/g, '$1077B'],
  [/\bA076\b/g, 'A077A'], [/\bA077\b/g, 'A077B'], [/\bdown076\b/g, 'down077a'], [/\bD076C\b/g, 'D077AC'],
  [/\bCONTRATO_076\b/g, 'CONTRATO_077A'], [/\bCOMPROVANTE_076\b/g, 'COMPROVANTE_077A'], [/\bext-077\b/g, 'ext-077b'],
  [/\b(ATALHOS|TIPOS)_077\b/g, '$1_077B'], [/\brecursos077\b/g, 'recursos077b'], [/\br077\b/g, 'r077b'],
  [/\b076\b/g, '077a'], [/\b077\b/g, '077b'],
];
const mudados = [];
for (const f of arquivos) {
  const p = path.join(W, f);
  let t; try { t = fs.readFileSync(p, 'utf8'); } catch { continue; }
  if (!/07[67]/.test(t)) continue;
  let n = t;
  for (const [re, para] of regras) n = n.replace(re, para);
  if (n !== t) { fs.writeFileSync(p, n); mudados.push(f); }
}
console.log('conteúdo alterado em', mudados.length, 'arquivos:\n  ' + mudados.join('\n  '));
// Renomeações (git mv preserva o histórico).
const renomear = git('ls-files').split('\n').filter((f) => /20261009_07[67]_|migration-07[67]\.|coexistencia-077\./.test(f));
for (const f of renomear) {
  let n = f;
  for (const [re, para] of regras.slice(0, 5)) n = n.replace(re, para);
  if (n !== f) { git('mv', f, n); console.log('mv', f, '->', n); }
}
