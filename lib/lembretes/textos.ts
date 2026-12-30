import type { Lembrete, Motivo } from "./regras.ts";

/** Textos aprovados por Felipe em 29/12/2026 (D-LA-7: fixos na primeira versão). Usados na tela e no texto para copiar. */
export const diaBr = (dia: string) => dia.split("-").reverse().join("/");
export const reais = (centavos: number) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] || nome;

export function textoDaMensagem(l: Lembrete, buffet: string): string {
  const ola = `Olá, ${primeiroNome(l.familia)}!`;
  if (l.festa) {
    const f = l.festa;
    return `${ola} Sua festa no ${buffet} está marcada para ${diaBr(f.data)}, das ${f.inicio} às ${f.fim}, para ${f.convidados} convidados. Está tudo certo?`;
  }
  const soma = l.parcelas.reduce((s, p) => s + p.saldoCentavos, 0);
  const nomes = l.parcelas.map((p) => `${p.numero} de ${p.total}`);
  const datas = [...new Set(l.parcelas.map((p) => diaBr(p.dataFesta)))];
  const parcela = nomes.length === 1 ? `da parcela ${nomes[0]}` : `das parcelas ${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}`;
  const festa = datas.length === 1 ? `da sua festa de ${datas[0]}` : `das suas festas de ${datas.slice(0, -1).join(", ")} e ${datas.at(-1)}`;
  return `${ola} Passando para lembrar ${parcela} ${festa} no ${buffet}: ${reais(soma)}, com vencimento em ${diaBr(l.vencimento!)}. Se você já pagou, desconsidere esta mensagem.`;
}

/** Por que não lembrar e o que fazer. `destino`: para onde o atalho da linha leva. */
export const MOTIVOS: Record<Motivo, { titulo: string; acao: string; destino: "FINANCEIRO" | "CLIENTE" | "CONTRATO" | "FESTA" | null }> = {
  CONTRATO_CANCELADO: { titulo: "Contrato cancelado.", acao: "Nada a fazer.", destino: null },
  FESTA_REMOVIDA: { titulo: "Festa removida.", acao: "Confira o contrato se isso não era esperado.", destino: "CONTRATO" },
  CONTRATO_SEM_ASSINATURA: { titulo: "O contrato ainda não foi assinado.", acao: "O lembrete vale depois da assinatura.", destino: "CONTRATO" },
  PIX_PRONTO: { titulo: "Pix recebido, falta confirmar.", acao: "Confirme em Contas a receber para dar baixa. Não cobre esta família.", destino: "FINANCEIRO" },
  PIX_CONFERIR: { titulo: "Há um Pix para conferir.", acao: "Confira em Contas a receber antes de falar com a família.", destino: "FINANCEIRO" },
  PIX_CONFERIDO_SEM_BAIXA: { titulo: "O Pix foi conferido, mas a parcela continua aberta.", acao: "Se o dinheiro entrou, registre o pagamento. Se não entrou, fale com a família.", destino: "FINANCEIRO" },
  PIX_SEM_RESPOSTA: { titulo: "O Asaas não respondeu sobre o Pix desta parcela.", acao: "O sistema tenta de novo sozinho. Confira antes de cobrar.", destino: "FINANCEIRO" },
  PIX_DESCONECTADO: { titulo: "Esta parcela tinha um Pix gerado quando a conta do Asaas foi desligada.", acao: "Confira no Asaas se foi pago. Se foi, registre o pagamento.", destino: "FINANCEIRO" },
  FAMILIA_AVISOU: { titulo: "A família avisou que já pagou.", acao: "Confira e registre o pagamento.", destino: "FINANCEIRO" },
  PEDIU_PARA_PARAR: { titulo: "Pediu para não receber mensagens.", acao: "Combine por telefone.", destino: null },
  CLIENTE_INATIVO: { titulo: "O cadastro da família está inativo.", acao: "Confira o cadastro.", destino: "CLIENTE" },
  SEM_TELEFONE: { titulo: "Sem WhatsApp no cadastro.", acao: "Complete o cadastro para a família entrar na lista.", destino: "CLIENTE" },
  FESTA_INCOMPLETA: { titulo: "Falta horário ou número de convidados na festa.", acao: "Complete no contrato.", destino: "CONTRATO" },
  LIMITE_DE_MENSAGENS: { titulo: "A família já tem mensagens demais nesses dias.", acao: "O limite é 1 por dia e 3 em 7 dias.", destino: null },
  PAUSADO_FAMILIA: { titulo: "Pausado por você.", acao: "A família inteira está pausada.", destino: null },
  PAUSADO_MENSAGEM: { titulo: "Pausado por você.", acao: "Só esta mensagem.", destino: null },
};
