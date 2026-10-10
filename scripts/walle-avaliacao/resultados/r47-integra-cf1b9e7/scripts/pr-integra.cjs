// Descrição da PR após integrar o staging cf1b9e7 em 1fed2e0; registra a colisão 076/077 com o staging 57d0e71.
const fs = require('fs');
const p = process.argv[2];
let t = fs.readFileSync(p, 'utf8');
const EOL = t.includes('\r\n') ? '\r\n' : '\n';
const troca = (de0, para0) => {
  const de = de0.split('\n').join(EOL), para = para0.split('\n').join(EOL);
  const n = t.split(de).length - 1;
  if (n !== 1) throw new Error(`${n} ocorrências de: ${de0.slice(0, 70)}`);
  t = t.replace(de, para);
};
troca("- **Head:** `whatsapp/walle-r47-textos-limite-20261010` (a partir de `62497b1`, que segue preservada; contém `e66f727` e o\n  staging local `6de4442` integrado)",
  "- **Head:** `whatsapp/walle-r47-integra-cf1b9e7-20261010` (a partir de `1fed2e0`, que segue preservada, com o staging\n  `cf1b9e7` integrado)");
troca("> Push permanece fora do escopo. Leia os bloqueadores do relatório final de gates.",
  "> Push permanece fora do escopo. Leia os bloqueadores do relatório final de gates.\n>\n" +
  "> **Bloqueio de numeração:** o staging remoto lido às 08:44Z de 10/10 (`57d0e71`, posterior ao `cf1b9e7` integrado) criou\n" +
  "> `20261010_076_cpf_por_empresa` e `20261010_077_regras_pagamento_empresa`. As 076 e 077 desta PR colidem com elas: renumerar\n" +
  "> as migrations do atendimento e integrar `57d0e71` antes de qualquer push.");
troca("- **Números livres não são reserva.** 076–078 estavam livres na última leitura local; isso não comprova reserva entre\n  sessões. Reconferir antes do push e antes de aplicar.",
  "- **Números livres não são reserva.** 076–078 estavam livres na leitura de 05:20Z (`cf1b9e7`); às 08:44Z o staging\n" +
  "  (`57d0e71`) já usava 076 e 077 para outras migrations. Os números desta PR precisam ser renumerados e reconferidos antes\n" +
  "  do push e antes de aplicar.");
troca("- Staging local `6de4442` integrado sem conflito (sem fetch); o remoto pode ter andado — reler antes do push.",
  "- Staging `cf1b9e7` (lido no GitHub às 05:20Z) integrado sem conflito em `whatsapp/walle-r47-integra-cf1b9e7-20261010`;\n" +
  "  conferidos AdminShell (permissão `financeiroCompleto` + ícone do Atendimento), navegação (Atendimento em Operação; o\n" +
  "  filtro de plano só esconde contas a pagar, fluxo e relatórios) e regras de arquitetura (composition roots do WhatsApp e\n" +
  "  barreira de plano convivem). O Atendimento não depende de plano nesta PR.\n" +
  "- **Colisão de migrations:** o staging remoto avançou para `57d0e71` com 076 (`cpf_por_empresa`) e 077\n" +
  "  (`regras_pagamento_empresa`). Antes do push: renumerar 076–078 do atendimento para números livres nessa leitura,\n" +
  "  integrar `57d0e71`, repetir os gates. Números livres continuam não sendo reserva entre sessões.");
fs.writeFileSync(p, t);
console.log('ok');
