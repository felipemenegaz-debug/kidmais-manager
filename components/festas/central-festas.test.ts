import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// "Em contratação" é um link para outra tela, mas na Central de Festas aparece como as abas: botão em caixa, não texto sublinhado.
test('Central de Festas: "Em contratação" usa a caixa de botão das abas', () => {
  const fonte = readFileSync('components/festas/FestaConsole.tsx', 'utf8');
  assert.match(fonte, /<nav aria-label="Central de Festas" className=\{styles\.tabs\}><Link className=\{styles\.button\} href="\/admin\/oportunidades">Em contratação<\/Link>/);
  const css = readFileSync('components/festas/festa.module.css', 'utf8');
  assert.match(css, /\.page a\.button\{[^}]*text-decoration:none/);
  assert.match(css, /\.tabs button,\.tabs a\{flex:1 1 130px;padding:10px;text-align:center\}/);
});
