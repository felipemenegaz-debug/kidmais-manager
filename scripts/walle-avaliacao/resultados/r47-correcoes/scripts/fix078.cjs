const fs = require('fs');
const sub = (p, de, para) => { const t = fs.readFileSync(p, 'utf8'); const eol = t.includes('\r\n') ? '\r\n' : '\n'; const a = de.join(eol), b = para.join(eol); if (!t.includes(a)) throw new Error('trecho não encontrado em ' + p); fs.writeFileSync(p, t.replace(a, b)); console.log('ok', p); };
sub('migrations/20261009_078_wall_e_atendimento.sql',
  ['-- existentes continuam válidas (prontas atuais viram PUBLICADA ou ARQUIVADA conforme `ativa`). Com a 078 aplicada, o', '-- down da 077 falha fechado (a FK do arquivo depende de `midia_tipo`): desfazer a 078 antes.'],
  ['-- existentes continuam válidas (prontas atuais viram PUBLICADA ou ARQUIVADA conforme `ativa`). Com a 078 aplicada, o', '-- down da 077 recusa por guarda explícita (a FK do arquivo NÃO bastava: o DROP COLUMN a derrubaria junto): desfazer', '-- a 078 antes. Ordem: 078 → 077 → 076 → 065 → 060.']);
sub('rollback/20261009_078_wall_e_atendimento_down.sql',
  ['-- Ordem: este down vem ANTES do down da 077 (a FK do arquivo da mensagem depende de `midia_tipo`).'],
  ['-- Ordem: 078 → 077 → 076 → 065 → 060. Este down vem ANTES do down da 077, que recusa enquanto qualquer objeto da 078', '-- existir (guarda explícita; a FK do arquivo sozinha não impedia o down da 077).']);
