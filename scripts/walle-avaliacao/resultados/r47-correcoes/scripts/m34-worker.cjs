// Troca de trechos preservando o fim de linha do arquivo (CRLF ou LF). Uso: node m34-worker.cjs <arquivo>
const fs = require('fs');
const p = process.argv[2];
let t = fs.readFileSync(p, 'utf8');
const EOL = t.includes('\r\n') ? '\r\n' : '\n';
const troca = (de0, para0) => {
  const de = de0.split('\n').join(EOL), para = para0.split('\n').join(EOL);
  if (!t.includes(de)) throw new Error('não achei: ' + de0.slice(0, 80));
  t = t.replace(de, para);
};
troca("async function encaminharSemResposta(tx: DbExecutor, mensagem: Mensagem, conversa: Conversa, origem: OrigemSemResposta) {",
      "async function encaminharSemResposta(tx: DbExecutor, conversa: Conversa, entrada: Pick<Mensagem, 'id' | 'texto'> | null, origem: OrigemSemResposta) {");
troca("  await tx.query(\"UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND estado IN ('PENDENTE','PROCESSANDO')\", [mensagem.id]);",
      "  if (entrada) await tx.query(\"UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND estado IN ('PENDENTE','PROCESSANDO')\", [entrada.id]);");
troca("    const pausa = !semAutomatico(conversa) && pausaPedidaNaRecepcao(mensagem.texto);",
      "    const pausa = !!entrada && !semAutomatico(conversa) && pausaPedidaNaRecepcao(entrada.texto);");
troca("      if (mensagem.direcao === 'ENTRADA' && valida) await encaminharSemResposta(tx, mensagem, conversa, 'AUTOMACAO_DESLIGADA');\n      else if (mensagem.direcao === 'SAIDA' && valida && conversa.estado === 'IA') await encaminharSemResposta(tx, { ...mensagem, direcao: 'ENTRADA', texto: null }, conversa, 'AUTOMACAO_DESLIGADA');",
      "      // Entrada válida: equipe, sem resposta. Saída automática com a conversa ainda na IA: a conversa vai para a equipe\n      // (o cliente ficaria sem resposta) e a saída é cancelada junto. Demais casos (obsoletas): canceladas.\n      if (mensagem.direcao === 'ENTRADA' && valida) await encaminharSemResposta(tx, conversa, mensagem, 'AUTOMACAO_DESLIGADA');\n      else if (mensagem.direcao === 'SAIDA' && valida && conversa.estado === 'IA') await encaminharSemResposta(tx, conversa, null, 'AUTOMACAO_DESLIGADA');");
fs.writeFileSync(p, t);
console.log('ok', p);
