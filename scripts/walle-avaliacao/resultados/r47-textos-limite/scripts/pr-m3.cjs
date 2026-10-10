// M3 da revisão de 62497b1: descrição da PR — migrations desta entrega, estado do banco não verificado, E2a antigo
// histórico, números livres ≠ reserva; e os textos do limite (M1/B6). Preserva o fim de linha.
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
troca("- **Head:** `whatsapp/walle-r47-limite-silencio-20261010` (a partir de `e66f727`, que segue preservada, com o staging local\n  `6de4442` integrado)",
  "- **Head:** `whatsapp/walle-r47-textos-limite-20261010` (a partir de `62497b1`, que segue preservada; contém `e66f727` e o\n  staging local `6de4442` integrado)");
troca("`feat(whatsapp): atendimento WhatsApp com Wall-e (r47) — migrations 060/065/076–078 não aplicadas, canal desligado`",
  "`feat(whatsapp): atendimento WhatsApp com Wall-e (r47) — migrations 060, 065, 076, 077 e 078 (esta PR não as aplica), canal desligado`");
troca("- migrations não aplicadas;",
  "- esta PR não aplica migrations (o estado do banco de staging não foi verificado nesta entrega);");
troca("### Migrations (todas exigem autorização explícita; nenhuma aplicada)",
  "### Migrations desta entrega: 060, 065, 076, 077 e 078\n\n" +
  "- **Esta entrega não aplica migrations.** Cada aplicação exige autorização explícita própria.\n" +
  "- **Estado do banco de staging: não verificado.** Os arquivos na branch não dizem o que está aplicado no banco; nesta\n" +
  "  entrega não houve leitura do banco (nem E2a, nem leitura remota).\n" +
  "- **O E2a antigo é histórico.** O E2a de 04/10 (\"aplicar 060/064/065\") não autoriza aplicação atual: a 064 da #80 virou a\n" +
  "  076, o staging andou e a lista mudou. Só um E2a novo e datado, contra o commit final, define o que falta.\n" +
  "- **Migrations a aplicar:** somente as desta entrega (060, 065, 076, 077 e 078) que esse E2a novo mostrar ausentes —\n" +
  "  nunca um intervalo (\"060–078\" incluiria migrations que não são desta PR).\n" +
  "- **Números livres não são reserva.** 076–078 estavam livres na última leitura local; isso não comprova reserva entre\n" +
  "  sessões. Reconferir antes do push e antes de aplicar.\n\n" +
  "| Migration | Conteúdo | Relação com a #80 / fase B |");
// a tabela original começa logo abaixo do título; remove o cabeçalho duplicado que vinha depois da linha em branco
troca("| Relação com a #80 / fase B |\n\n| Migration | Conteúdo | Relação com a #80 / fase B |",
  "| Relação com a #80 / fase B |");
troca("- Homologação em staging: deploy manual autorizado; aplicação das migrations com E2a e backup; roteiro U1–U10 e P1–P8.",
  "- Homologação em staging: deploy manual autorizado; E2a novo e datado; aplicação, com autorização própria, backup e\n" +
  "  restauração comprovada, só das migrations desta entrega (060, 065, 076, 077, 078) que o E2a novo mostrar ausentes;\n" +
  "  roteiro U1–U10 e P1–P8 (H9a2: limite diário em silêncio).");
troca("o atendimento automático só deve ser ligado com a 078 aplicada (as migrations 060–078 entram juntas).",
  "o atendimento automático só deve ser ligado com a 078 aplicada (as cinco migrations desta entrega — 060, 065, 076, 077 e\n078 — entram juntas, na ordem, conforme o E2a novo).");
troca("- Migrations 076–078: conferência de disponibilidade não constitui reserva entre sessões. Reserva ainda pendente.",
  "- Migrations desta entrega: 060, 065, 076, 077 e 078. Esta entrega não aplica migrations; estado do banco de staging não\n" +
  "  verificado; o E2a antigo é histórico e não autoriza aplicação atual.\n" +
  "- Migrations 076–078: conferência de disponibilidade não constitui reserva entre sessões. Reserva ainda pendente.\n" +
  "- Textos do limite diário (revisão de `62497b1`): a tela de configuração, o roteiro de homologação (H9a2), a ativação em\n" +
  "  staging e o quadro de respostas iniciais agora dizem que o limite esgotado vai para a equipe em silêncio, sem mensagem\n" +
  "  fixa; comentários de `core.ts` e `worker.ts` alinhados.");
fs.writeFileSync(p, t);
console.log('ok');
