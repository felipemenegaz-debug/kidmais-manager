import type { PedidoLembrete } from "./pausas.ts";
import { ehPausa, type Lembrete, type Motivo } from "./regras.ts";
import type { LembreteDaTela, ListaLembretes } from "./servico.ts";

/** Textos aprovados por Felipe em 29/12/2026 (D-LA-7: fixos na primeira versão). Usados na tela e no texto para copiar. */
export const diaBr = (dia: string) => dia.split("-").reverse().join("/");
export const reais = (centavos: number) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const plural = (n: number, um: string, mais: string) => `${n} ${n === 1 ? um : mais}`;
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

/** O que fazer com a impedida; quando a parcela pode ser liberada, o texto aponta o botão. */
export function acaoDaLinha(l: LembreteDaTela, podePausar: boolean) {
  if (!l.motivo) return "";
  const { acao } = MOTIVOS[l.motivo], conferido = l.motivo === "PIX_CONFERIDO_SEM_BAIXA";
  if (l.liberar) return conferido ? "Se o dinheiro entrou, registre o pagamento. Se não entrou, libere o lembrete." : `${acao} Se não foi, libere o lembrete.`;
  // Conferido e sem o botão: há "Já paguei" ou outro Pix sem resposta na mesma parcela, e o dinheiro ainda pode ter entrado.
  return conferido && podePausar ? "A família avisou que pagou ou há outro Pix sem resposta. Confira em Contas a receber antes de cobrar." : acao;
}

/**
 * O aviso depois de decidir. Sai só da lista que o servidor devolveu, conferindo cada parcela do pedido: num pedido repetido, ou se
 * outra pessoa decidiu antes, ele diz como a lista ficou, nunca o que foi pedido.
 */
export function avisoDaDecisao(pedido: PedidoLembrete, l: LembreteDaTela, depois: ListaLembretes) {
  const quem = l.familia;
  if (pedido.acao === "liberar") {
    const tem = (x: LembreteDaTela) => x.parcelas.some((p) => p.parcelaId === pedido.parcelaId);
    if (depois.livres.some(tem)) return `Lembrete de ${quem} liberado. Ele está em Para lembrar.`;
    return depois.impedidas.some(tem) ? `Liberado, mas ainda há outro motivo para não lembrar ${quem}. Veja em Não lembrar agora.` : `Esta parcela de ${quem} não aparece mais na lista.`;
  }
  const familia = pedido.acao === "pausar" ? pedido.alcance === "FAMILIA" : l.motivo === "PAUSADO_FAMILIA";
  if (familia) {
    const livre = depois.livres.some((x) => x.clienteId === l.clienteId), presas = depois.impedidas.filter((x) => x.clienteId === l.clienteId);
    if (!livre && !presas.length) return `${quem} não tem mais mensagens na lista.`;
    if (pedido.acao === "pausar") {
      const n = presas.filter((x) => x.motivo === "PAUSADO_FAMILIA").length;
      return n ? `${plural(n, "mensagem pausada", "mensagens pausadas")} para ${quem}.`
        : livre ? `Nada foi pausado, porque alguém já desfez essa pausa. ${quem} continua em Para lembrar.` : `A lista mudou. Veja ${quem} em Não lembrar agora.`;
    }
    const pausada = presas.some((x) => ehPausa(x.motivo));
    if (livre) return pausada ? `${quem} voltou para a lista, mas ainda há mensagem pausada. Veja em Não lembrar agora.` : `${quem} voltou para a lista.`;
    return pausada ? `Ainda há uma pausa para ${quem}. Veja em Não lembrar agora.`
      : `A pausa de ${quem} acabou, mas ainda há outro motivo para não lembrar.`;
  }
  // Uma mensagem: cada parcela (ou a festa) que ela juntava precisa estar na mesma situação; o grupo pode ter mudado.
  const situacoes = new Set(l.chaves.map((k) => {
    if (depois.livres.some((x) => x.chaves.includes(k))) return "LIVRE";
    const presa = depois.impedidas.find((x) => x.chaves.includes(k));
    return !presa ? "AUSENTE" : ehPausa(presa.motivo) ? "PAUSADA" : "OUTRO_MOTIVO";
  }));
  if (situacoes.size !== 1) return `A mensagem de ${quem} mudou. Confira as parcelas dela em Para lembrar e em Não lembrar agora.`;
  const [situacao] = situacoes, pausar = pedido.acao === "pausar";
  if (situacao === "AUSENTE") return `Esta mensagem de ${quem} não aparece mais na lista.`;
  if (situacao === "PAUSADA") return pausar ? `1 mensagem pausada para ${quem}.` : `Ainda há uma pausa para ${quem}. Veja em Não lembrar agora.`;
  if (situacao === "LIVRE") return pausar ? `Nada foi pausado, porque alguém já desfez essa pausa. ${quem} continua em Para lembrar.` : `A mensagem de ${quem} voltou para a lista.`;
  return pausar ? `A lista mudou. Veja ${quem} em Não lembrar agora.` : `A pausa de ${quem} acabou, mas ainda há outro motivo para não lembrar.`;
}
