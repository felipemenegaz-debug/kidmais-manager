// Achados M1/B6 da revisão de 62497b1: textos que ainda prometiam a mensagem fixa no limite diário. Preserva o fim de linha.
const fs = require('fs');
const path = require('path');
const raiz = process.argv[2];
const trocar = (arq, pares) => {
  const p = path.join(raiz, arq);
  let t = fs.readFileSync(p, 'utf8');
  const EOL = t.includes('\r\n') ? '\r\n' : '\n';
  for (const [de0, para0] of pares) {
    const de = de0.split('\n').join(EOL), para = para0.split('\n').join(EOL);
    const n = t.split(de).length - 1;
    if (n !== 1) throw new Error(`${arq}: ${n} ocorrências de: ${de0.slice(0, 70)}`);
    t = t.replace(de, para);
  }
  fs.writeFileSync(p, t);
  console.log('ok', arq);
};
trocar('components/admin/atendimento/ConfiguracaoAtendimento.tsx', [[
  'Ao atingir o limite, a conversa vai para a equipe com uma mensagem fixa de encaminhamento.',
  'Ao atingir o limite, a conversa vai para a equipe em silêncio: o cliente não recebe nenhuma mensagem automática.']]);
trocar('lib/whatsapp/atendimento/core.ts', [[
  '/** Texto fixo quando a IA não pode responder (modelo, orçamento ou limite): encaminha sem inventar conteúdo. */',
  '/** Texto fixo quando a IA não pode responder (modelo indisponível ou orçamento recusado): encaminha sem inventar conteúdo.\n *  Limite diário de respostas esgotado NÃO usa este texto: a conversa vai para a equipe em silêncio (M1, worker). */']]);
trocar('lib/whatsapp/atendimento/worker.ts', [[
  ' * Modelo indisponível, orçamento recusado ou limite de respostas atingido: a conversa vai para a equipe e o contato\n * recebe só o texto fixo de encaminhamento.',
  ' * Modelo indisponível ou orçamento recusado: a conversa vai para a equipe e o contato recebe só o texto fixo de\n * encaminhamento (limite diário esgotado não passa por aqui: vai em silêncio, `encaminharPorLimite`).']]);
trocar('docs/WHATSAPP_ROTEIRO_HOMOLOGACAO.md', [[
  '| H9a | Orçamento | PostgreSQL 8b (modelo indisponível) e 8d (limite) (`a55aed8`) | Teto baixo de staging: o contato recebe o texto fixo e a conversa vai para a equipe | Tela; trace de recusa de orçamento | E7 |',
  '| H9a | Orçamento | PostgreSQL 8b (modelo indisponível) (`a55aed8`) | Teto baixo de staging: o contato recebe o texto fixo e a conversa vai para a equipe | Tela; trace de recusa de orçamento | E7 |\n' +
  '| H9a2 | Limite diário de respostas | PostgreSQL 8d e `limite-silencio` S1/S4 (correção M1) | Limite da tela em 1: a segunda mensagem vai para a equipe **em silêncio** — o contato não recebe nenhuma mensagem automática (nem o texto fixo) e o modelo não é chamado | Tela: "Aguardando atendente", motivo "Limite diário de respostas automáticas atingido"; aparelho sem mensagem nova | E7 |']]);
trocar('docs/WHATSAPP_ATIVACAO_STAGING.md', [[
  '- **H9:** com o limite de respostas da tela em 1, a segunda pergunta encaminha sem chamar o modelo.',
  '- **H9:** com o limite de respostas da tela em 1, a segunda pergunta vai para a equipe em silêncio: sem chamar o modelo e sem mensagem fixa ao contato (correção M1).']]);
trocar('docs/WHATSAPP_RESPOSTAS_INICIAIS.md', [[
  '| 9 | **Falha da IA, orçamento ou limite** (`MENSAGEM_ENCAMINHAMENTO`) |',
  '| 9 | **Falha da IA ou orçamento** (`MENSAGEM_ENCAMINHAMENTO`; desde a correção M1, o limite diário de respostas esgotado não envia este texto: a conversa vai para a equipe em silêncio) |']]);
