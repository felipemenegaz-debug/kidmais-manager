import { localSaoPaulo } from './domain.ts';

/** Convites da equipe (M02-F2): mensagem pronta e links. Sem dependência de servidor (a tela usa direto). */

export type DadosMensagem = { nome: string; buffet: string; funcao: string; inicio: Date | string; fim: Date | string; prazo: Date | string; link: string };

/** Texto local sem fuso ("2027-06-04T15:00", como vem a vaga da tela) já está no horário de São Paulo: lido pelos próprios caracteres. */
const LOCAL_SEM_FUSO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

function dataHora(d: Date | string) {
  // Sem isto, new Date("…T15:00") seria lido no fuso do navegador e o convite sairia com a hora errada fora de Brasília (r2, P2).
  const l = typeof d === 'string' && LOCAL_SEM_FUSO.test(d) ? d : localSaoPaulo(new Date(d));
  return { data: `${l.slice(8, 10)}/${l.slice(5, 7)}`, hora: l.slice(11, 16) };
}

/**
 * Mensagem pronta para copiar ou abrir no WhatsApp (wa.me). Sem valor: o valor aparece só depois que a pessoa abre o
 * convite. O sistema NÃO envia nada; repetir a mensagem não cria oferta nem muda o prazo.
 */
export function mensagemPronta(m: DadosMensagem) {
  const ini = dataHora(m.inicio), fim = dataHora(m.fim), prazo = dataHora(m.prazo);
  return `Olá, ${m.nome}! ${m.buffet} convida você para trabalhar como ${m.funcao} no dia ${ini.data}, das ${ini.hora} às ${fim.hora}. `
    + `Veja os detalhes e responda até ${prazo.data} às ${prazo.hora}: ${m.link}`;
}

/** Link do WhatsApp com a mensagem; sem telefone válido, só o texto (a pessoa escolhe o contato). */
export function linkWhatsApp(telefone: string | null, texto: string) {
  const d = (telefone ?? '').replace(/\D+/g, '');
  const numero = d.length === 10 || d.length === 11 ? '55' + d : d.length >= 12 && d.length <= 13 ? d : '';
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

/** Link do convite: o segredo vai no fragmento. */
export function linkDoConvite(origem: string, segredo: string) { return `${origem.replace(/\/+$/, '')}/acesso/equipe#t=${segredo}`; }

/** Data e hora no horário de São Paulo para a tela: "04/06 às 15:00" (P3 da r2: prazo e histórico do painel). */
export function diaEHora(d: Date | string) { const x = dataHora(d); return x.data + ' às ' + x.hora; }

/** Valor em reais sempre com centavos ("R$ 180,00"): é o valor do convite, sem arredondar na leitura (P3 da r2). */
export function reaisComCentavos(centavos: number) {
  const inteiro = Math.trunc(centavos / 100), resto = Math.abs(centavos % 100);
  return 'R$ ' + inteiro.toLocaleString('pt-BR') + ',' + String(resto).padStart(2, '0');
}

export function textoValor(centavos: number | null) { return centavos === null ? 'a combinar com o buffet' : reaisComCentavos(centavos); }

/** Compensação por dispensa: vazio ou zero = "sem compensação" (decisão 5 do maestro), nunca "R$ 0,00". */
export function textoCompensacao(centavos: number | null | undefined) { return !centavos ? 'sem compensação' : reaisComCentavos(centavos); }
