// Descrição da PR após a renumeração 076 → 077a, 077 → 077b (078 mantida) e a integração do staging 5a626ea.
const fs = require('fs');
const p = process.argv[2];
let t = fs.readFileSync(p, 'utf8');
const EOL = t.includes('\r\n') ? '\r\n' : '\n';
const troca = (de0, para0) => {
  const de = de0.split('\n').join(EOL), para = para0.split('\n').join(EOL);
  const n = t.split(de).length - 1;
  if (n !== 1) throw new Error(`${n} ocorrências de: ${de0.slice(0, 80)}`);
  t = t.replace(de, para);
};
troca("- **Head:** `whatsapp/walle-r47-integra-cf1b9e7-20261010` (a partir de `1fed2e0`, que segue preservada, com o staging\n  `cf1b9e7` integrado)",
  "- **Head:** `whatsapp/walle-r47-renumera-20261010` (a partir de `c9213868`, que segue preservada; migrations do atendimento\n  renumeradas e staging `5a626ea` integrado)");
troca("> **Bloqueio de numeração:** o staging remoto lido às 08:44Z de 10/10 (`57d0e71`, posterior ao `cf1b9e7` integrado) criou\n" +
  "> `20261010_076_cpf_por_empresa` e `20261010_077_regras_pagamento_empresa`. As 076 e 077 desta PR colidem com elas: renumerar\n" +
  "> as migrations do atendimento e integrar `57d0e71` antes de qualquer push.",
  "> **Numeração (10/10):** o staging criou `20261010_076_cpf_por_empresa` e `20261010_077_regras_pagamento_empresa`. As\n" +
  "> migrations desta PR que colidiam foram renumeradas: **076 → 077a** (mensagens prontas) e **077 → 077b** (mídia das\n" +
  "> prontas); a **078** (Wall-e) não colidia e foi mantida. Staging `5a626ea` integrado. Números livres não são reserva:\n" +
  "> reconferir imediatamente antes do push.");
troca("`feat(whatsapp): atendimento WhatsApp com Wall-e (r47) — migrations 060, 065, 076, 077 e 078 (esta PR não as aplica), canal desligado`",
  "`feat(whatsapp): atendimento WhatsApp com Wall-e (r47) — migrations 060, 065, 077a, 077b e 078 (esta PR não as aplica), canal desligado`");
troca("- **Fase B (`1f938d2`, não publicada):** os 30 arquivos estão incluídos como 077, com todos os 127 nomes de teste.",
  "- **Fase B (`1f938d2`, não publicada):** os 30 arquivos estão incluídos como 077b (antes 077, originalmente 066), com todos\n  os 127 nomes de teste.");
troca("### Migrations desta entrega: 060, 065, 076, 077 e 078", "### Migrations desta entrega: 060, 065, 077a, 077b e 078");
troca("- **O E2a antigo é histórico.** O E2a de 04/10 (\"aplicar 060/064/065\") não autoriza aplicação atual: a 064 da #80 virou a\n  076, o staging andou e a lista mudou.",
  "- **O E2a antigo é histórico.** O E2a de 04/10 (\"aplicar 060/064/065\") não autoriza aplicação atual: a 064 da #80 virou a\n  076 e depois a 077a, o staging andou e a lista mudou.");
troca("- **Migrations a aplicar:** somente as desta entrega (060, 065, 076, 077 e 078) que esse E2a novo mostrar ausentes —",
  "- **Migrations a aplicar:** somente as desta entrega (060, 065, 077a, 077b e 078) que esse E2a novo mostrar ausentes —");
troca("- **Números livres não são reserva.** 076–078 estavam livres na leitura de 05:20Z (`cf1b9e7`); às 08:44Z o staging\n" +
  "  (`57d0e71`) já usava 076 e 077 para outras migrations. Os números desta PR precisam ser renumerados e reconferidos antes\n" +
  "  do push e antes de aplicar.",
  "- **Números livres não são reserva.** 076–078 estavam livres na leitura de 05:20Z (`cf1b9e7`); às 08:44Z o staging\n" +
  "  (`57d0e71`) já usava 076 e 077. Não há mecanismo de reserva de números no repositório (só o inventário explícito de\n" +
  "  `check-migrations.mjs` e comentários de coordenação); o primeiro a publicar no staging fica com o número. 077a/077b/078\n" +
  "  estão livres na leitura de 09:03Z (`5a626ea`) — isso não os reserva: reconferir antes do push e antes de aplicar.");
troca("| `20261009_076_whatsapp_mensagens_prontas` | biblioteca de mensagens prontas e favoritas | era a 064 da #80; só o número mudou |\n" +
  "| `20261009_077_whatsapp_prontas_midia` | foto e vídeo nas prontas e no envio | era a 066 da fase B; só o número mudou |",
  "| `20261009_077a_whatsapp_mensagens_prontas` | biblioteca de mensagens prontas e favoritas | era a 064 da #80 (depois 073, 076); só o número mudou |\n" +
  "| `20261009_077b_whatsapp_prontas_midia` | foto e vídeo nas prontas e no envio | era a 066 da fase B (depois 074, 077); só o número mudou |");
troca("**Renumeração:** as migrations do atendimento passaram de 073–075 para 076–078 porque o staging ocupou 073, 074, 074a e 075.",
  "**Renumeração (correspondência):**\n\n" +
  "| Conteúdo | #80 / fase B | 07/10 | 09/10 | **10/10 (atual)** |\n|---|---|---|---|---|\n" +
  "| mensagens prontas | 064 | 073 | 076 | **077a** |\n| mídia das prontas | 066 | 074 | 077 | **077b** |\n| Wall-e | — | 075 | 078 | **078** (mantida) |\n\n" +
  "- 09/10: o staging ocupou 073, 074, 074a e 075. 10/10: o staging ocupou 076 (`cpf_por_empresa`) e 077\n" +
  "  (`regras_pagamento_empresa`).\n" +
  "- A 078 não colidia e foi mantida: 077a/077b seguem o padrão de sufixo do projeto (006a, 055a–d, 074a) e deixam a 078\n" +
  "  depois das duas de que ela depende, no inventário e na ordem de nome.\n" +
  "- Flags de rollback: `kidmais.rollback_076_descartar_prontas` → `kidmais.rollback_077a_descartar_prontas`;\n" +
  "  `kidmais.rollback_077_descartar_midias`/`_descartar_prontas_midia` → `kidmais.rollback_077b_*`; as da 078 não mudam.\n" +
  "- Evidências históricas (relatórios e logs anteriores) mantêm os números da época; esta tabela é a correspondência.");
troca("**Coexistência:**\n- nenhuma das cinco altera objeto ou dado do staging;",
  "**Coexistência:**\n- nenhuma das cinco altera objeto ou dado do staging;\n" +
  "- com a 076 (CPF por empresa) e a 077 (regras de pagamento) do staging, nas duas ordens: postchecks dos dois lados; cada\n" +
  "  down do atendimento preserva objetos e dados sintéticos delas; os downs delas falham fechado com dados e, sem eles, não\n" +
  "  tocam o atendimento (suíte `coexistencia-cpf-pagamento`);\n" +
  "- o inventário do staging em `5a626ea` não registrava a própria 076/077 (8 testes de `production.test.mjs` falham nesse\n" +
  "  SHA); esta PR as registra;");
troca("**Ordem de rollback:** 078 → 077 → 076 → 065 → 060.", "**Ordem de rollback:** 078 → 077b → 077a → 065 → 060.");
troca("  restauração comprovada, só das migrations desta entrega (060, 065, 076, 077, 078) que o E2a novo mostrar ausentes;",
  "  restauração comprovada, só das migrations desta entrega (060, 065, 077a, 077b, 078) que o E2a novo mostrar ausentes;");
troca("o atendimento automático só deve ser ligado com a 078 aplicada (as cinco migrations desta entrega — 060, 065, 076, 077 e\n078 — entram juntas, na ordem, conforme o E2a novo).",
  "o atendimento automático só deve ser ligado com a 078 aplicada (as cinco migrations desta entrega — 060, 065, 077a, 077b e\n078 — entram juntas, na ordem, conforme o E2a novo).");
troca("- Migrations desta entrega: 060, 065, 076, 077 e 078. Esta entrega não aplica migrations;",
  "- Migrations desta entrega: 060, 065, 077a, 077b e 078 (antes 076/077/078; ver a correspondência). Esta entrega não aplica migrations;");
troca("- Migrations 076–078: conferência de disponibilidade não constitui reserva entre sessões. Reserva ainda pendente.",
  "- Migrations 077a/077b/078: conferência de disponibilidade não constitui reserva entre sessões; não existe mecanismo de\n  reserva no repositório.");
troca("- **Colisão de migrations:** o staging remoto avançou para `57d0e71` com 076 (`cpf_por_empresa`) e 077\n" +
  "  (`regras_pagamento_empresa`). Antes do push: renumerar 076–078 do atendimento para números livres nessa leitura,\n" +
  "  integrar `57d0e71`, repetir os gates. Números livres continuam não sendo reserva entre sessões.",
  "- **Colisão de migrations resolvida (10/10):** 076 → 077a e 077 → 077b; 078 mantida. Staging `5a626ea` (relido às\n" +
  "  09:03Z) integrado sem conflito; a 076/077 do staging registradas no inventário; coexistência com CPF por empresa e\n" +
  "  regras de pagamento provada (`coexistencia-cpf-pagamento`). O atendimento não usa CPF nem regras de pagamento: a busca\n" +
  "  por contato (`buscarClientesPorContatoExato`) e o preço do Wall-e (`calcularResumoComercial`) não mudaram; desconto no\n" +
  "  Pix continua sendo negociação, passada à equipe.");
fs.writeFileSync(p, t);
console.log('ok');
